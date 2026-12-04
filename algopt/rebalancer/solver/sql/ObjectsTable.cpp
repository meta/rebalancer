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

#include "algopt/rebalancer/solver/sql/ObjectsTable.h"

#include "algopt/rebalancer/entities/ObjectDimension.h"
#include "algopt/rebalancer/entities/Objects.h"
#include "algopt/rebalancer/entities/ObjectScalarDimension.h"
#include "algopt/rebalancer/entities/Partition.h"
#include "algopt/rebalancer/entities/Universe.h"

#include <fmt/format.h>

#include <algorithm>
#include <stdexcept>

namespace facebook::rebalancer {

ObjectsTable::ObjectsTable(const entities::Universe* universe)
    : universe_(universe), name_(universe->getObjectTypeName() + "s") {
  std::vector<entities::PartitionId> partitions;
  for (const auto id : universe->getPartitionIds()) {
    if (universe->getPartition(id).isDisjoint()) {
      partitions.push_back(id);
    }
  }
  const auto& objects = universe->getObjects();
  std::vector<entities::DimensionId> dimensions;
  for (const auto id : objects.getDimensionIds()) {
    const auto& dimension = objects.getDimension(id);
    if (dimension.size() == 1 && !dimension.isDynamic() &&
        !dimension.isRoutingConfigBased()) {
      dimensions.push_back(id);
    }
  }
  const auto nameOf = [&](auto id) -> const std::string& {
    return universe->getEntityName(id);
  };
  std::ranges::sort(partitions, {}, nameOf);
  std::ranges::sort(dimensions, {}, nameOf);

  columns_.push_back({universe->getObjectTypeName()});
  getters_.emplace_back([universe](entities::ObjectId object) -> SqlValue {
    return universe->getEntityName(object);
  });
  for (const auto id : partitions) {
    columns_.push_back({nameOf(id)});
    getters_.emplace_back(
        [universe,
         groups = &universe->getPartition(id).getObjectIdToGroupIds()](
            entities::ObjectId object) -> SqlValue {
          const auto group = groups->find(object);
          if (group == groups->end()) {
            return {};
          }
          return universe->getEntityName(group->second.front());
        });
  }
  for (const auto id : dimensions) {
    columns_.push_back({nameOf(id)});
    getters_.emplace_back(
        [dimension = &objects.getDimension(id).only()](
            entities::ObjectId object) -> SqlValue {
          return dimension->getValue(object);
        });
  }
}

std::string_view ObjectsTable::getName() const {
  return name_;
}

const std::vector<SqlColumn>& ObjectsTable::getColumns() const {
  return columns_;
}

std::size_t ObjectsTable::getRowCount() const {
  return universe_->getNumObjects();
}

SqlValue ObjectsTable::getValue(std::size_t row, std::size_t column) const {
  if (row >= getRowCount()) {
    throw std::out_of_range(fmt::format("Table {} has no row {}", name_, row));
  }
  return getters_.at(column)(
      entities::ObjectId(static_cast<entities::EntityIdType>(row)));
}

std::vector<std::size_t> ObjectsTable::getChangedRows(
    const MoveSet& /*moves*/) const {
  return {};
}

} // namespace facebook::rebalancer
