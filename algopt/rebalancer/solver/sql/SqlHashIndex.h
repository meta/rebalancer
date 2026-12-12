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

#include "algopt/rebalancer/solver/sql/SqlTable.h"

#include <folly/container/F14Map.h>

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

namespace facebook::rebalancer {

/**
 * The rows of an SqlTable by the hash of their values in some of its columns,
 * to look rows up by value. Values that SQL finds equal hash alike: numbers by
 * their value, whether integer or real, and text by its bytes. NULL hashes like
 * any other value, so every row is in a bucket.
 */
class SqlHashIndex {
 public:
  // Indexes the rows of `table` by their values in `columns`, indices into its
  // getColumns(). `table` must outlive the index and keep its number of rows.
  // Throws std::invalid_argument for a column that the table doesn't have.
  SqlHashIndex(const SqlTable& table, std::vector<std::size_t> columns);

  const std::vector<std::size_t>& getColumns() const;

  // The number of distinct hashes of the rows' values, which is about their
  // number of distinct values, NULL included.
  std::size_t getKeyCount() const;

  // The rows that may hold `values`, one per column in the order of
  // getColumns(), in no particular order: all the rows that do, and possibly a
  // few others whose values only share a hash with them. Valid until the next
  // update(). Throws std::invalid_argument unless there is one value per
  // column.
  std::span<const std::size_t> find(std::span<const SqlValue> values) const;

  // Re-reads `rows` once their values have changed, and moves each row whose
  // hash changed to its new bucket. Throws std::out_of_range, and changes
  // nothing, if the table doesn't have one of the rows.
  void update(std::span<const std::size_t> rows);

 private:
  std::uint64_t hashRow(std::size_t row) const;

  // Adds `row`, whose hash is `hash`, to the bucket of `hash`.
  void insert(std::size_t row, std::uint64_t hash);

  const SqlTable& table_;
  std::vector<std::size_t> columns_;
  // By hash: the rows that have it.
  folly::F14FastMap<std::uint64_t, std::vector<std::size_t>> rows_;
  // By row: its hash when last read, and its position in the bucket of that
  // hash.
  std::vector<std::uint64_t> hashes_;
  std::vector<std::size_t> positions_;
};

} // namespace facebook::rebalancer
