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

#include "algopt/rebalancer/solver/sql/AssignmentTable.h"

#include "algopt/rebalancer/entities/Partition.h"
#include "algopt/rebalancer/entities/Scope.h"
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/moves/Move.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"

#include <fmt/format.h>

#include <algorithm>
#include <stdexcept>
#include <string>

namespace facebook::rebalancer {

AssignmentTable::AssignmentTable(
    const entities::Universe& universe,
    const std::function<entities::ContainerId(entities::ObjectId)>&
        getContainer)
    : universe_(universe) {
  std::vector<entities::PartitionId> partitions;
  for (const auto id : universe.getPartitionIds()) {
    if (universe.getPartition(id).isDisjoint()) {
      partitions.push_back(id);
    }
  }
  std::vector<entities::ScopeId> scopes;
  for (const auto id : universe.getScopeIds()) {
    if (universe.getEntityName(id) != universe.getContainerTypeName()) {
      scopes.push_back(id);
    }
  }
  const auto nameOf = [&](auto id) -> const std::string& {
    return universe.getEntityName(id);
  };
  std::ranges::sort(partitions, {}, nameOf);
  std::ranges::sort(scopes, {}, nameOf);

  columns_.push_back({universe.getObjectTypeName()});
  getters_.emplace_back([&universe](entities::ObjectId object) -> SqlValue {
    return universe.getEntityName(object);
  });
  columns_.push_back({universe.getContainerTypeName()});
  getters_.emplace_back(
      [&universe, getContainer](entities::ObjectId object) -> SqlValue {
        return universe.getEntityName(getContainer(object));
      });
  for (const auto id : partitions) {
    columns_.push_back({nameOf(id)});
    getters_.emplace_back(
        [&universe,
         groups = &universe.getPartition(id).getObjectIdToGroupIds()](
            entities::ObjectId object) -> SqlValue {
          const auto group = groups->find(object);
          if (group == groups->end()) {
            return {};
          }
          return universe.getEntityName(group->second.front());
        });
  }
  for (const auto id : scopes) {
    columns_.push_back({nameOf(id)});
    getters_.emplace_back(
        [&universe, getContainer, scope = &universe.getScope(id)](
            entities::ObjectId object) -> SqlValue {
          const auto item = scope->getScopeItemId(getContainer(object));
          if (!item.has_value()) {
            return {};
          }
          return universe.getEntityName(*item);
        });
  }
}

std::string_view AssignmentTable::getName() const {
  return "assignment";
}

const std::vector<SqlColumn>& AssignmentTable::getColumns() const {
  return columns_;
}

std::size_t AssignmentTable::getRowCount() const {
  return universe_.getNumObjects();
}

SqlValue AssignmentTable::getValue(std::size_t row, std::size_t column) const {
  if (row >= getRowCount()) {
    throw std::out_of_range(
        fmt::format("The assignment table has no row {}", row));
  }
  return getters_.at(column)(
      entities::ObjectId(static_cast<entities::EntityIdType>(row)));
}

std::vector<std::size_t> AssignmentTable::getChangedRows(
    const MoveSet& moves) const {
  std::vector<std::size_t> rows;
  rows.reserve(moves.size());
  for (const auto& move : moves) {
    rows.push_back(move.getObject().asIndex());
  }
  return rows;
}

} // namespace facebook::rebalancer
