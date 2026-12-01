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

#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/entities/Partition.h"
#include "algopt/rebalancer/entities/Universe.h"

#include <fmt/format.h>

#include <algorithm>
#include <stdexcept>
#include <string>

namespace facebook::rebalancer {

AssignmentTable::AssignmentTable(const entities::Universe& universe) {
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
  columns_.push_back({universe.getContainerTypeName()});
  for (const auto id : partitions) {
    columns_.push_back({nameOf(id)});
  }
  for (const auto id : scopes) {
    columns_.push_back({nameOf(id)});
  }
}

std::string_view AssignmentTable::getName() const {
  return "assignment";
}

const std::vector<SqlColumn>& AssignmentTable::getColumns() const {
  return columns_;
}

std::size_t AssignmentTable::getRowCount() const {
  return 0;
}

SqlValue AssignmentTable::getValue(std::size_t row, std::size_t column) const {
  throw std::out_of_range(
      fmt::format(
          "The assignment table has no rows, so no value at row {}, column {}",
          row,
          column));
}

} // namespace facebook::rebalancer
