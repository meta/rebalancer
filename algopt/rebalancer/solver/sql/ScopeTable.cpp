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

#include "algopt/rebalancer/solver/sql/ScopeTable.h"

#include "algopt/rebalancer/entities/Scope.h"
#include "algopt/rebalancer/entities/ScopeDimension.h"
#include "algopt/rebalancer/entities/Universe.h"

#include <algorithm>

namespace facebook::rebalancer {

ScopeTable::ScopeTable(
    const entities::Universe* universe,
    entities::ScopeId scopeId)
    : name_(universe->getEntityName(scopeId) + "s") {
  const auto& scope = universe->getScope(scopeId);
  std::vector<entities::DimensionId> dimensions;
  for (const auto id : scope.getDimensionIds()) {
    dimensions.push_back(id);
  }
  std::ranges::sort(
      dimensions, {}, [&](entities::DimensionId id) -> const std::string& {
        return universe->getEntityName(id);
      });

  columns_.push_back({universe->getEntityName(scopeId)});
  getters_.emplace_back([universe](entities::ScopeItemId item) -> SqlValue {
    return universe->getEntityName(item);
  });
  for (const auto id : dimensions) {
    columns_.push_back({universe->getEntityName(id)});
    getters_.emplace_back(
        [dimension =
             &scope.getDimension(id)](entities::ScopeItemId item) -> SqlValue {
          return dimension->getValue(item);
        });
  }
  items_ = scope.getScopeItemIds();
  std::ranges::sort(items_);
}

std::string_view ScopeTable::getName() const {
  return name_;
}

const std::vector<SqlColumn>& ScopeTable::getColumns() const {
  return columns_;
}

std::size_t ScopeTable::getRowCount() const {
  return items_.size();
}

SqlValue ScopeTable::getValue(std::size_t row, std::size_t column) const {
  return getters_.at(column)(items_.at(row));
}

std::vector<std::size_t> ScopeTable::getChangedRows(
    const MoveSet& /*moves*/) const {
  return {};
}

} // namespace facebook::rebalancer
