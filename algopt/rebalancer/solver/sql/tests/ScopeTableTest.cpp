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

#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/entities/Map.h"
#include "algopt/rebalancer/entities/tests/UniverseBuilderTestUtils.h"
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/moves/Move.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/sql/ContainersTable.h"
#include "algopt/rebalancer/solver/sql/ScopeTable.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <folly/container/irange.h>
#include <folly/coro/BlockingWait.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <algorithm>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <variant>
#include <vector>

namespace facebook::rebalancer::tests {

namespace {

using Members = entities::Map<std::string, std::vector<std::string>>;

std::vector<std::string> getColumnNames(const SqlTable& table) {
  std::vector<std::string> names;
  for (const auto& column : table.getColumns()) {
    names.push_back(column.name);
  }
  return names;
}

// Hosts h1 to h4:
// - rack r1 holds h1 and h2, r2 holds h3, and h4 is in no rack;
// - zone z1 holds every host;
// - racks have power 100 on r1 and 50 by default, and network 10 on r2 and 40
//   by default;
// - hosts have cpu 8 on h1 and 1 by default.
std::shared_ptr<const entities::Universe> buildRacks() {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(
      Members{{"h1", {"t1"}}, {"h2", {}}, {"h3", {}}, {"h4", {}}});
  folly::coro::blockingWait(
      builder.addScope("rack", {{"r1", {"h1", "h2"}}, {"r2", {"h3"}}}));
  folly::coro::blockingWait(
      builder.addScope("zone", {{"z1", {"h1", "h2", "h3", "h4"}}}));
  folly::coro::blockingWait(builder.addScopeDimension(
      "power", builder.scopeId("rack"), {{"r1", 100}}, 50));
  folly::coro::blockingWait(builder.addScopeDimension(
      "network", builder.scopeId("rack"), {{"r2", 10}}, 40));
  folly::coro::blockingWait(builder.addScopeDimension(
      "cpu", builder.scopeId("host"), {{"h1", 8}}, 1));
  return builder.buildUniverse();
}

TEST(ScopeTableTest, IsNamedAfterTheScope) {
  const auto universe = buildRacks();
  const ScopeTable table(universe.get(), universe->getScopeId("rack"));
  EXPECT_EQ(table.getName(), "racks");
  EXPECT_THAT(
      getColumnNames(table), testing::ElementsAre("rack", "network", "power"));
  EXPECT_EQ(table.getRowCount(), 2);
}

TEST(ScopeTableTest, HasOnlyTheItemColumnWithoutDimensions) {
  const auto universe = buildRacks();
  SqlDatabase database;
  database.addTable(
      std::make_unique<ScopeTable>(
          universe.get(), universe->getScopeId("zone")));
  auto query = database.prepare("SELECT * FROM zones");
  std::vector<std::vector<std::string>> rows;
  query.forEachRow([&](std::span<const SqlValue> row) {
    auto& values = rows.emplace_back();
    for (const auto& value : row) {
      values.emplace_back(std::get<std::string_view>(value));
    }
  });
  EXPECT_EQ(rows, (std::vector<std::vector<std::string>>{{"z1"}}));
}

TEST(ScopeTableTest, ReadsTheItemsAndTheirDimensions) {
  const auto universe = buildRacks();
  SqlDatabase database;
  database.addTable(
      std::make_unique<ScopeTable>(
          universe.get(), universe->getScopeId("rack")));
  auto query =
      database.prepare("SELECT rack, network, power FROM racks ORDER BY rack");
  std::vector<std::tuple<std::string, double, double>> rows;
  query.forEachRow([&](std::span<const SqlValue> row) {
    rows.emplace_back(
        std::get<std::string_view>(row[0]),
        std::get<double>(row[1]),
        std::get<double>(row[2]));
  });
  EXPECT_EQ(
      rows,
      (std::vector<std::tuple<std::string, double, double>>{
          {"r1", 40, 100}, {"r2", 10, 50}}));
}

TEST(ScopeTableTest, HasOneRowPerItemSortedById) {
  const auto universe = buildRacks();
  const auto rack = universe->getScopeId("rack");
  const ScopeTable table(universe.get(), rack);
  std::vector<entities::ScopeItemId> items;
  for (const auto row : folly::irange(table.getRowCount())) {
    items.push_back(universe->getScopeItemId(
        rack,
        std::string(
            std::get<std::string_view>(table.getValue(row, /*column=*/0)))));
  }
  EXPECT_THAT(
      items,
      testing::UnorderedElementsAre(
          universe->getScopeItemId(rack, "r1"),
          universe->getScopeItemId(rack, "r2")));
  EXPECT_TRUE(std::ranges::is_sorted(items));
}

TEST(ScopeTableTest, JoinsTheContainersTable) {
  const auto universe = buildRacks();
  SqlDatabase database;
  database.addTable(std::make_unique<ContainersTable>(universe.get()));
  database.addTable(
      std::make_unique<ScopeTable>(
          universe.get(), universe->getScopeId("rack")));
  auto query = database.prepare(
      "SELECT h.host, r.power FROM hosts h JOIN racks r ON r.rack = h.rack "
      "ORDER BY h.host");
  std::vector<std::tuple<std::string, double>> rows;
  query.forEachRow([&](std::span<const SqlValue> row) {
    rows.emplace_back(
        std::get<std::string_view>(row[0]), std::get<double>(row[1]));
  });
  EXPECT_EQ(
      rows,
      (std::vector<std::tuple<std::string, double>>{
          {"h1", 100}, {"h2", 100}, {"h3", 50}}));
}

TEST(ScopeTableTest, RejectsColumnsWithTheSameName) {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(Members{{"h1", {"t1"}}});
  folly::coro::blockingWait(builder.addScope("rack", {{"r1", {"h1"}}}));
  folly::coro::blockingWait(
      builder.addScopeDimension("Rack", builder.scopeId("rack"), {}, 1));
  const auto universe = builder.buildUniverse();
  SqlDatabase database;
  EXPECT_THAT(
      [&] {
        database.addTable(
            std::make_unique<ScopeTable>(
                universe.get(), universe->getScopeId("rack")));
      },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("two columns named rack")));
}

TEST(ScopeTableTest, RejectsCellsOutsideTheTable) {
  const auto universe = buildRacks();
  const ScopeTable table(universe.get(), universe->getScopeId("rack"));
  EXPECT_THROW(table.getValue(/*row=*/2, /*column=*/0), std::out_of_range);
  EXPECT_THROW(table.getValue(/*row=*/0, /*column=*/3), std::out_of_range);
}

TEST(ScopeTableTest, ChangesNoRows) {
  const auto universe = buildRacks();
  MoveSet moves;
  moves.insert(Move(
      universe->getObjectId("t1"),
      universe->getContainerId("h1"),
      universe->getContainerId("h2")));
  EXPECT_THAT(
      ScopeTable(universe.get(), universe->getScopeId("rack"))
          .getChangedRows(moves),
      testing::IsEmpty());
}

} // namespace

} // namespace facebook::rebalancer::tests
