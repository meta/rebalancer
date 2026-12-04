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
 * The objects table that SQL move types query: one row per object. The table
 * and its columns are named after the problem's own names, so with tasks in
 * jobs, the table is `tasks` and its columns are:
 * - the object type, `task`: the object's name;
 * - one per partition whose groups don't overlap, sorted by name, such as
 *   `job`: the object's group, or NULL;
 * - one per object dimension with a single static value per object, sorted by
 *   name, such as `cpu`: the object's value. Dynamic and routing dimensions,
 *   whose values depend on where the object is, and dimensions with several
 *   values per object have no column.
 */
class ObjectsTable : public SqlTable {
 public:
  // Row i is the object of `universe` whose id is i. `universe` must outlive
  // the table.
  explicit ObjectsTable(const entities::Universe* universe);

  std::string_view getName() const override;

  const std::vector<SqlColumn>& getColumns() const override;

  std::size_t getRowCount() const override;

  SqlValue getValue(std::size_t row, std::size_t column) const override;

  // None: moves change no object's values.
  std::vector<std::size_t> getChangedRows(const MoveSet& moves) const override;

 private:
  const entities::Universe* universe_;
  std::string name_;
  std::vector<SqlColumn> columns_;
  // By column: the column's value for an object.
  std::vector<std::function<SqlValue(entities::ObjectId)>> getters_;
};

} // namespace facebook::rebalancer
