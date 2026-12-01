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

#include "algopt/rebalancer/entities/Map.h"
#include "algopt/rebalancer/entities/tests/UniverseBuilderTestUtils.h"
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/sql/ContainersTable.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <folly/coro/BlockingWait.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace facebook::rebalancer::tests {

namespace {

using Members = entities::Map<std::string, std::vector<std::string>>;
using Rows = std::vector<std::vector<std::string>>;

// Reads every row, with "NULL" for NULL. Every other value must be text.
Rows readRows(SqlQuery& query) {
  Rows rows;
  query.forEachRow([&](std::span<const SqlValue> row) {
    auto& values = rows.emplace_back();
    for (const auto& value : row) {
      values.emplace_back(
          std::holds_alternative<std::monostate>(value)
              ? "NULL"
              : std::get<std::string_view>(value));
    }
  });
  return rows;
}

std::vector<std::string> getColumnNames(const SqlTable& table) {
  std::vector<std::string> names;
  for (const auto& column : table.getColumns()) {
    names.push_back(column.name);
  }
  return names;
}

// h4 is empty; h3 and h4 are in no rack, and h4 is in no zone.
std::shared_ptr<const entities::Universe> buildHosts() {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(
      Members{
          {"h1", {"t1", "t2"}}, {"h2", {"t3"}}, {"h3", {"t4"}}, {"h4", {}}});
  folly::coro::blockingWait(
      builder.addScope("zone", {{"z1", {"h1", "h2", "h3"}}}));
  folly::coro::blockingWait(builder.addScope("rack", {{"r1", {"h1", "h2"}}}));
  return builder.buildUniverse();
}

TEST(ContainersTableTest, IsNamedAfterTheContainerType) {
  const auto universe = buildHosts();
  const ContainersTable table(universe.get());
  EXPECT_EQ(table.getName(), "hosts");
  EXPECT_THAT(
      getColumnNames(table), testing::ElementsAre("host", "rack", "zone"));
}

TEST(ContainersTableTest, ListsEveryContainer) {
  const auto universe = buildHosts();
  SqlDatabase database;
  database.addTable(std::make_unique<ContainersTable>(universe.get()));
  auto query = database.prepare("SELECT * FROM hosts ORDER BY host");
  EXPECT_EQ(
      readRows(query),
      (Rows{
          // host, rack, zone
          {"h1", "r1", "z1"},
          {"h2", "r1", "z1"},
          {"h3", "NULL", "z1"},
          {"h4", "NULL", "NULL"},
      }));
}

TEST(ContainersTableTest, RejectsColumnsWithTheSameName) {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(Members{{"h1", {"t1"}}});
  folly::coro::blockingWait(builder.addScope("HOST", {{"i1", {"h1"}}}));
  const auto universe = builder.buildUniverse();
  SqlDatabase database;
  EXPECT_THAT(
      [&] {
        database.addTable(std::make_unique<ContainersTable>(universe.get()));
      },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("two columns named host")));
}

TEST(ContainersTableTest, HasOneRowPerContainerAtItsId) {
  const auto universe = buildHosts();
  const ContainersTable table(universe.get());
  EXPECT_EQ(table.getRowCount(), 4);
  for (const auto* host : {"h1", "h2", "h3", "h4"}) {
    EXPECT_EQ(
        std::get<std::string_view>(table.getValue(
            universe->getContainerId(host).asIndex(), /*column=*/0)),
        host);
  }
}

TEST(ContainersTableTest, RejectsCellsOutsideTheTable) {
  const auto universe = buildHosts();
  const ContainersTable table(universe.get());
  EXPECT_THROW(table.getValue(/*row=*/4, /*column=*/0), std::out_of_range);
  EXPECT_THROW(table.getValue(/*row=*/0, /*column=*/3), std::out_of_range);
}

} // namespace

} // namespace facebook::rebalancer::tests
