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

#pragma once

#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/entities/Set.h"
#include "algopt/rebalancer/solver/moves/Move.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <variant>
#include <vector>

namespace facebook::rebalancer {

namespace entities {
class Universe;
} // namespace entities

/**
 * Reads the move sets that an SQL move type query returns, one batch at a
 * time. The query returns 2 to 4 columns, read by position:
 * - the name of an object to move;
 * - the name of its destination container;
 * - optionally, a move set: contiguous rows with the same move set form one
 *   move set, and a row without one (NULL, or no third column) is a move set of
 *   its own;
 * - optionally, a batch: contiguous rows with the same batch, NULL included,
 *   form one batch, so without the fourth column all rows form one batch. A
 *   move set ends with its batch, so its value only needs to be unique within
 *   its batch.
 * Each move takes the object out of its current container, which
 * `getContainer` returns. The reader doesn't check whether the problem allows
 * the moves, such as moves of fixed objects: that is up to its caller.
 *
 * A reader reads one run of the query, from its first row. Set the query's
 * parameters before creating it, and apply no moves while it reads. The query,
 * the universe, and whatever `getContainer` reads, must outlive the reader.
 */
class MoveSetBatchReader {
 public:
  // Throws std::invalid_argument unless `query` returns 2 to 4 columns.
  MoveSetBatchReader(
      SqlQuery& query,
      const entities::Universe& universe,
      const std::function<entities::ContainerId(entities::ObjectId)>&
          getContainer);

  // The move sets of the next batch, in the order of their rows, or an empty
  // vector once the rows run out. Throws std::invalid_argument on rows that can
  // only come from a query bug: a name that isn't text or that the universe
  // doesn't know, a move into the object's current container, an object moved
  // twice in one move set, and a move set or batch whose rows aren't
  // contiguous. The batch ends where a row of the next batch starts, so that
  // row's errors surface here too.
  std::vector<MoveSet> nextBatch();

 private:
  // A move set or batch value that outlives its row: text is copied.
  using Value = std::variant<std::monostate, std::int64_t, double, std::string>;

  SqlQuery& query_;
  const entities::Universe& universe_;
  std::function<entities::ContainerId(entities::ObjectId)> getContainer_;
  // The batch value of the latest row read.
  Value batch_;
  // The batch values of the batches before it.
  entities::Set<Value> finishedBatches_;
  // The move and the move set value of the first row of the next batch, whose
  // rows start with it: reading it ended the previous batch.
  std::optional<Move> nextBatchMove_;
  Value nextBatchMoveSet_;
};

} // namespace facebook::rebalancer
