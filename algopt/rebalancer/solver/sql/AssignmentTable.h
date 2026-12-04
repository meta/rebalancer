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
#include <string_view>
#include <vector>

namespace facebook::rebalancer {

namespace entities {
class Universe;
} // namespace entities

/**
 * The `assignment` table that SQL move types query: one row per object, with
 * columns named after the problem's own names:
 * - the object type: the object's name;
 * - the container type: the name of the object's current container;
 * - one per partition whose groups don't overlap, sorted by name: the object's
 *   group, or NULL;
 * - one per scope, sorted by name: the scope item of the object's current
 *   container, or NULL. The scope named after the container type, whose items
 *   are the containers themselves, is the container type column.
 */
class AssignmentTable : public SqlTable {
 public:
  // Row i is the object of `universe` whose id is i. Cells call `getContainer`
  // for the object's current container when they are read, so queries see the
  // latest assignment. `universe`, and whatever `getContainer` reads, must
  // outlive the table.
  AssignmentTable(
      const entities::Universe& universe,
      const std::function<entities::ContainerId(entities::ObjectId)>&
          getContainer);

  std::string_view getName() const override;

  const std::vector<SqlColumn>& getColumns() const override;

  std::size_t getRowCount() const override;

  SqlValue getValue(std::size_t row, std::size_t column) const override;

  // The rows of the moved objects.
  std::vector<std::size_t> getChangedRows(const MoveSet& moves) const override;

 private:
  const entities::Universe& universe_;
  std::vector<SqlColumn> columns_;
  // By column: the column's value for an object.
  std::vector<std::function<SqlValue(entities::ObjectId)>> getters_;
};

} // namespace facebook::rebalancer
