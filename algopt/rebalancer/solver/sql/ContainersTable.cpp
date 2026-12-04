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

#include "algopt/rebalancer/solver/sql/ContainersTable.h"

#include "algopt/rebalancer/entities/Containers.h"
#include "algopt/rebalancer/entities/Scope.h"
#include "algopt/rebalancer/entities/ScopeDimension.h"
#include "algopt/rebalancer/entities/Universe.h"

#include <fmt/format.h>

#include <algorithm>
#include <stdexcept>
#include <string>

namespace facebook::rebalancer {

ContainersTable::ContainersTable(const entities::Universe* universe)
    : universe_(universe), name_(universe->getContainerTypeName() + "s") {
  std::vector<entities::ScopeId> scopes;
  for (const auto id : universe->getScopeIds()) {
    if (universe->getEntityName(id) != universe->getContainerTypeName()) {
      scopes.push_back(id);
    }
  }
  const auto& containerScope = universe->getScope(
      universe->getScopeId(universe->getContainerTypeName()));
  std::vector<entities::DimensionId> dimensions;
  for (const auto id : containerScope.getDimensionIds()) {
    dimensions.push_back(id);
  }
  const auto nameOf = [&](auto id) -> const std::string& {
    return universe->getEntityName(id);
  };
  std::ranges::sort(scopes, {}, nameOf);
  std::ranges::sort(dimensions, {}, nameOf);

  columns_.push_back({universe->getContainerTypeName()});
  getters_.emplace_back(
      [universe](entities::ContainerId container) -> SqlValue {
        return universe->getEntityName(container);
      });
  for (const auto id : scopes) {
    columns_.push_back({nameOf(id)});
    getters_.emplace_back(
        [universe, scope = &universe->getScope(id)](
            entities::ContainerId container) -> SqlValue {
          const auto item = scope->getScopeItemId(container);
          if (!item.has_value()) {
            return {};
          }
          return universe->getEntityName(*item);
        });
  }
  for (const auto id : dimensions) {
    columns_.push_back({nameOf(id)});
    getters_.emplace_back(
        [scope = &containerScope, dimension = &containerScope.getDimension(id)](
            entities::ContainerId container) -> SqlValue {
          return dimension->getValue(scope->getScopeItemId(container).value());
        });
  }
}

std::string_view ContainersTable::getName() const {
  return name_;
}

const std::vector<SqlColumn>& ContainersTable::getColumns() const {
  return columns_;
}

std::size_t ContainersTable::getRowCount() const {
  return universe_->getContainers().getContainerIds().size();
}

SqlValue ContainersTable::getValue(std::size_t row, std::size_t column) const {
  if (row >= getRowCount()) {
    throw std::out_of_range(fmt::format("Table {} has no row {}", name_, row));
  }
  return getters_.at(column)(
      entities::ContainerId(static_cast<entities::EntityIdType>(row)));
}

std::vector<std::size_t> ContainersTable::getChangedRows(
    const MoveSet& /*moves*/) const {
  return {};
}

} // namespace facebook::rebalancer
