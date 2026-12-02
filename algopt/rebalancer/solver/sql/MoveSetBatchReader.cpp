// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

#include "algopt/rebalancer/solver/sql/MoveSetBatchReader.h"

#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/moves/Move.h"

#include <fmt/format.h>
#include <folly/Overload.h>

#include <algorithm>
#include <span>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace facebook::rebalancer {

namespace {

// MoveSetBatchReader::Value, which is private.
using Value = std::variant<std::monostate, std::int64_t, double, std::string>;

Value copy(const SqlValue& value) {
  return std::visit(
      folly::overload(
          [](std::string_view text) -> Value { return std::string(text); },
          [](auto other) -> Value { return other; }),
      value);
}

SqlValue view(const Value& value) {
  return std::visit(
      folly::overload(
          [](const std::string& text) -> SqlValue {
            return std::string_view(text);
          },
          [](auto other) -> SqlValue { return other; }),
      value);
}

std::string toString(const Value& value) {
  return std::visit(
      folly::overload(
          [](std::monostate) -> std::string { return "NULL"; },
          [](const auto& other) { return fmt::format("{}", other); }),
      value);
}

std::string_view getName(const SqlValue& value, std::string_view column) {
  if (const auto* name = std::get_if<std::string_view>(&value)) {
    return *name;
  }
  throw std::invalid_argument(
      fmt::format(
          "The {} column of an SQL move type query must hold names, not NULL "
          "or numbers",
          column));
}

entities::ObjectId getObjectId(
    const entities::Universe& universe,
    std::string_view name) {
  try {
    return universe.getObjectId(name);
  } catch (const std::out_of_range&) {
    throw std::invalid_argument(
        fmt::format(
            "An SQL move type query returned an unknown {}: {}",
            universe.getObjectTypeName(),
            name));
  }
}

entities::ContainerId getContainerId(
    const entities::Universe& universe,
    std::string_view name) {
  try {
    return universe.getContainerId(name);
  } catch (const std::out_of_range&) {
    throw std::invalid_argument(
        fmt::format(
            "An SQL move type query returned an unknown {}: {}",
            universe.getContainerTypeName(),
            name));
  }
}

// The move in `row`.
Move readMove(
    std::span<const SqlValue> row,
    const entities::Universe& universe,
    const std::function<entities::ContainerId(entities::ObjectId)>&
        getContainer) {
  const auto object = getObjectId(universe, getName(row[0], "first"));
  const auto destination = getContainerId(universe, getName(row[1], "second"));
  const auto source = getContainer(object);
  if (destination == source) {
    throw std::invalid_argument(
        fmt::format(
            "An SQL move type query moves {} into {}, which already holds it",
            universe.getEntityName(object),
            universe.getEntityName(destination)));
  }
  return Move(object, source, destination);
}

} // namespace

MoveSetBatchReader::MoveSetBatchReader(
    SqlQuery& query,
    const entities::Universe& universe,
    const std::function<entities::ContainerId(entities::ObjectId)>&
        getContainer)
    : query_(query), universe_(universe), getContainer_(getContainer) {
  if (const auto columns = query_.getColumnCount();
      columns < 2 || columns > 4) {
    throw std::invalid_argument(
        fmt::format(
            "An SQL move type query returns 2 to 4 columns (the object, its "
            "destination and, optionally, a move set and a batch), not {}",
            columns));
  }
  query_.reset();
}

std::vector<MoveSet> MoveSetBatchReader::nextBatch() {
  std::vector<MoveSet> batch;
  MoveSet moveSet;
  // NULL when the move set is a single row.
  Value moveSetValue;
  entities::Set<Value> finishedMoveSets;
  const auto finishMoveSet = [&] {
    if (!moveSet.empty()) {
      batch.push_back(std::exchange(moveSet, MoveSet()));
    }
    if (!std::holds_alternative<std::monostate>(moveSetValue)) {
      finishedMoveSets.insert(std::exchange(moveSetValue, Value()));
    }
  };

  // Whether a row of this batch has been read: none has in the first batch.
  bool started = nextBatchMove_.has_value();
  if (started) {
    moveSet.insert(*std::exchange(nextBatchMove_, std::nullopt));
    moveSetValue = std::exchange(nextBatchMoveSet_, Value());
  }
  bool ended = false;
  const auto onRow = [&](std::span<const SqlValue> row) {
    const SqlValue rowMoveSet = row.size() > 2 ? row[2] : SqlValue();
    const SqlValue rowBatch = row.size() > 3 ? row[3] : SqlValue();
    if (!started) {
      batch_ = copy(rowBatch);
      started = true;
    } else if (rowBatch != view(batch_)) {
      finishedBatches_.insert(std::exchange(batch_, copy(rowBatch)));
      if (finishedBatches_.contains(batch_)) {
        throw std::invalid_argument(
            fmt::format(
                "The rows of batch {} aren't contiguous: sort the SQL move "
                "type query's results by batch",
                toString(batch_)));
      }
      nextBatchMove_ = readMove(row, universe_, getContainer_);
      nextBatchMoveSet_ = copy(rowMoveSet);
      ended = true;
      return;
    }

    if (std::holds_alternative<std::monostate>(rowMoveSet) ||
        rowMoveSet != view(moveSetValue)) {
      finishMoveSet();
      moveSetValue = copy(rowMoveSet);
      if (finishedMoveSets.contains(moveSetValue)) {
        throw std::invalid_argument(
            fmt::format(
                "The rows of move set {} aren't contiguous: sort the SQL move "
                "type query's results by move set",
                toString(moveSetValue)));
      }
    }
    const auto move = readMove(row, universe_, getContainer_);
    if (std::ranges::any_of(moveSet, [&](const Move& other) {
          return other.getObject() == move.getObject();
        })) {
      throw std::invalid_argument(
          fmt::format(
              "An SQL move type query moves {} twice in one move set",
              universe_.getEntityName(move.getObject())));
    }
    moveSet.insert(move);
  };
  while (!ended && query_.nextRow(onRow)) {
  }
  finishMoveSet();
  return batch;
}

} // namespace facebook::rebalancer
