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

#include "algopt/rebalancer/solver/sql/SqlDatabaseFactory.h"

#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/sql/AssignmentTable.h"
#include "algopt/rebalancer/solver/sql/ContainersTable.h"
#include "algopt/rebalancer/solver/sql/ObjectsTable.h"
#include "algopt/rebalancer/solver/sql/ScopeTable.h"

namespace facebook::rebalancer {

std::unique_ptr<SqlDatabase> makeSqlDatabase(
    const entities::Universe* universe,
    const std::function<entities::ContainerId(entities::ObjectId)>&
        getContainer) {
  auto database = std::make_unique<SqlDatabase>();
  database->addTable(
      std::make_unique<AssignmentTable>(*universe, getContainer));
  database->addTable(std::make_unique<ContainersTable>(universe));
  database->addTable(std::make_unique<ObjectsTable>(universe));
  for (const auto scope : universe->getScopeIds()) {
    if (universe->getEntityName(scope) != universe->getContainerTypeName()) {
      database->addTable(std::make_unique<ScopeTable>(universe, scope));
    }
  }
  return database;
}

} // namespace facebook::rebalancer
