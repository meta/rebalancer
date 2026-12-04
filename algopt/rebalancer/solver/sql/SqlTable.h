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

#include "algopt/rebalancer/solver/moves/MoveSet.h"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace facebook::rebalancer {

/**
 * A value in an SQL table or query result: NULL (a default-constructed
 * SqlValue), an integer, a real number or text.
 */
using SqlValue =
    std::variant<std::monostate, std::int64_t, double, std::string_view>;

struct SqlColumn {
  std::string name;
};

/**
 * A read-only table that SQL queries can read once it is added to an
 * SqlDatabase. Its rows are numbered from 0 to getRowCount() - 1.
 */
class SqlTable {
 public:
  virtual ~SqlTable() = default;

  // The name queries use for the table.
  virtual std::string_view getName() const = 0;

  virtual const std::vector<SqlColumn>& getColumns() const = 0;

  virtual std::size_t getRowCount() const = 0;

  // The value of `column`, an index into getColumns(), in `row`. Text must stay
  // valid while the query that reads it runs.
  virtual SqlValue getValue(std::size_t row, std::size_t column) const = 0;

  // The rows whose values change once `moves` is applied.
  virtual std::vector<std::size_t> getChangedRows(
      const MoveSet& moves) const = 0;
};

} // namespace facebook::rebalancer
