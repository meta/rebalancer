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
 * The containers table that SQL move types query: one row per container, empty
 * or not. The table and its columns are named after the problem's own names,
 * so with hosts in racks, the table is `hosts` and its columns are:
 * - the container type, `host`: the container's name;
 * - one per scope, sorted by name, such as `rack`: the container's scope item,
 *   or NULL. The scope named after the container type, whose items are the
 *   containers themselves, is the container type column;
 * - one per container dimension, sorted by name, such as `cpu`: the
 *   container's value, or the dimension's default. Container dimensions are
 *   those of the scope named after the container type.
 */
class ContainersTable : public SqlTable {
 public:
  // Row i is the container of `universe` whose id is i. `universe` must
  // outlive the table.
  explicit ContainersTable(const entities::Universe* universe);

  std::string_view getName() const override;

  const std::vector<SqlColumn>& getColumns() const override;

  std::size_t getRowCount() const override;

  SqlValue getValue(std::size_t row, std::size_t column) const override;

  // None: moves change no container's values.
  std::vector<std::size_t> getChangedRows(const MoveSet& moves) const override;

 private:
  const entities::Universe* universe_;
  std::string name_;
  std::vector<SqlColumn> columns_;
  // By column: the column's value for a container.
  std::vector<std::function<SqlValue(entities::ContainerId)>> getters_;
};

} // namespace facebook::rebalancer
