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
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <functional>
#include <memory>

namespace facebook::rebalancer {

namespace entities {
class Universe;
} // namespace entities

/**
 * A new database with the tables that SQL move types query, named after the
 * problem's own names (see each table for its columns):
 * - `assignment` (AssignmentTable), which calls `getContainer` for an object's
 *   current container;
 * - the containers table, such as `hosts` (ContainersTable);
 * - the objects table, such as `tasks` (ObjectsTable);
 * - one table per scope, such as `racks` (ScopeTable), except the scope named
 *   after the container type, which the containers table covers.
 * `universe`, and whatever `getContainer` reads, must outlive the database.
 * Throws std::invalid_argument if SQL can't tell two of the tables apart, or
 * two columns of a table.
 */
std::unique_ptr<SqlDatabase> makeSqlDatabase(
    const entities::Universe* universe,
    const std::function<entities::ContainerId(entities::ObjectId)>&
        getContainer);

} // namespace facebook::rebalancer
