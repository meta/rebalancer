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

#include "algopt/rebalancer/solver/sql/SqlHashIndex.h"

#include <fmt/format.h>
#include <folly/container/irange.h>
#include <folly/hash/Hash.h>
#include <folly/Overload.h>

#include <bit>
#include <functional>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <variant>

namespace facebook::rebalancer {

namespace {

// Keep NULL, numbers and text in separate buckets.
enum : std::uint64_t { kNull = 1, kNumber = 2, kText = 3 };

// Integers hash as doubles, so that 1 and 1.0 hash alike. Integers beyond 2^53
// may share a double with their neighbors, which only adds rows to lookups.
std::uint64_t hashNumber(double number) {
  // -0.0 equals 0.0, but its bits differ.
  return folly::hash::hash_128_to_64(
      kNumber, std::bit_cast<std::uint64_t>(number == 0 ? 0.0 : number));
}

std::uint64_t hashValue(const SqlValue& value) {
  return std::visit(
      folly::overload(
          [](std::monostate) { return folly::hash::hash_128_to_64(kNull, 0); },
          [](std::int64_t number) {
            return hashNumber(static_cast<double>(number));
          },
          [](double number) { return hashNumber(number); },
          [](std::string_view text) {
            return folly::hash::hash_128_to_64(
                kText, std::hash<std::string_view>{}(text));
          }),
      value);
}

// The hash of some values and then `value`, given the hash of the former.
std::uint64_t addValue(std::uint64_t hash, const SqlValue& value) {
  return folly::hash::hash_128_to_64(hash, hashValue(value));
}

} // namespace

SqlHashIndex::SqlHashIndex(
    const SqlTable& table,
    std::vector<std::size_t> columns)
    : table_(table), columns_(std::move(columns)) {
  const auto columnCount = table_.getColumns().size();
  for (const auto column : columns_) {
    if (column >= columnCount) {
      throw std::invalid_argument(
          fmt::format(
              "Table {} has no column {} to index: it has {} columns",
              table_.getName(),
              column,
              columnCount));
    }
  }
  const auto rowCount = table_.getRowCount();
  hashes_.resize(rowCount);
  positions_.resize(rowCount);
  for (const auto row : folly::irange(rowCount)) {
    insert(row, hashRow(row));
  }
}

const std::vector<std::size_t>& SqlHashIndex::getColumns() const {
  return columns_;
}

std::size_t SqlHashIndex::getKeyCount() const {
  return rows_.size();
}

std::span<const std::size_t> SqlHashIndex::find(
    std::span<const SqlValue> values) const {
  if (values.size() != columns_.size()) {
    throw std::invalid_argument(
        fmt::format(
            "An index of table {} on {} columns can't look up {} values",
            table_.getName(),
            columns_.size(),
            values.size()));
  }
  std::uint64_t hash = 0;
  for (const auto& value : values) {
    hash = addValue(hash, value);
  }
  const auto rows = rows_.find(hash);
  if (rows == rows_.end()) {
    return {};
  }
  return rows->second;
}

void SqlHashIndex::update(std::span<const std::size_t> rows) {
  for (const auto row : rows) {
    if (row >= hashes_.size()) {
      throw std::out_of_range(
          fmt::format(
              "Table {} has no row {} to update in an index: it has {} rows",
              table_.getName(),
              row,
              hashes_.size()));
    }
  }
  for (const auto row : rows) {
    const auto hash = hashRow(row);
    if (hash == hashes_[row]) {
      continue;
    }
    // Takes the row out of its bucket by moving the bucket's last row into its
    // place.
    const auto bucket = rows_.find(hashes_[row]);
    auto& bucketRows = bucket->second;
    const auto lastRow = bucketRows.back();
    bucketRows[positions_[row]] = lastRow;
    positions_[lastRow] = positions_[row];
    bucketRows.pop_back();
    if (bucketRows.empty()) {
      rows_.erase(bucket);
    }
    insert(row, hash);
  }
}

std::uint64_t SqlHashIndex::hashRow(std::size_t row) const {
  std::uint64_t hash = 0;
  for (const auto column : columns_) {
    hash = addValue(hash, table_.getValue(row, column));
  }
  return hash;
}

void SqlHashIndex::insert(std::size_t row, std::uint64_t hash) {
  auto& bucketRows = rows_[hash];
  hashes_[row] = hash;
  positions_[row] = bucketRows.size();
  bucketRows.push_back(row);
}

} // namespace facebook::rebalancer
