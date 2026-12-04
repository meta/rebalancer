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
#include "algopt/rebalancer/solver/sql/SqlTable.h"

#include <cstddef>
#include <functional>
#include <string>
#include <string_view>
#include <vector>

namespace facebook::rebalancer {

namespace entities {
class Universe;
} // namespace entities

/**
 * The table of a scope that SQL move types query: one row per scope item. The
 * table and its columns are named after the problem's own names, so for racks,
 * the table is `racks` and its columns are:
 * - the scope, `rack`: the scope item's name;
 * - one per dimension of the scope, sorted by name, such as `power`: the scope
 *   item's value, or the dimension's default.
 * For the scope named after the container type, whose items are the
 * containers, the containers table has the same rows and more columns.
 */
class ScopeTable : public SqlTable {
 public:
  // Rows are the items of `scope`, sorted by id. `universe` must outlive the
  // table.
  ScopeTable(const entities::Universe* universe, entities::ScopeId scope);

  std::string_view getName() const override;

  const std::vector<SqlColumn>& getColumns() const override;

  std::size_t getRowCount() const override;

  SqlValue getValue(std::size_t row, std::size_t column) const override;

  // None: moves change no scope item's values.
  std::vector<std::size_t> getChangedRows(const MoveSet& moves) const override;

 private:
  std::string name_;
  std::vector<SqlColumn> columns_;
  // By row.
  std::vector<entities::ScopeItemId> items_;
  // By column: the column's value for a scope item.
  std::vector<std::function<SqlValue(entities::ScopeItemId)>> getters_;
};

} // namespace facebook::rebalancer
