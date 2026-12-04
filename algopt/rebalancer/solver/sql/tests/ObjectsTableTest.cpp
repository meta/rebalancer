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

#include "algopt/rebalancer/entities/builders/DimensionsBuilder.h"
#include "algopt/rebalancer/entities/builders/RoutingConfigsBuilder.h"
#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/entities/Map.h"
#include "algopt/rebalancer/entities/ObjectDimension.h"
#include "algopt/rebalancer/entities/RoutingConfig.h"
#include "algopt/rebalancer/entities/RoutingRing.h"
#include "algopt/rebalancer/entities/tests/UniverseBuilderTestUtils.h"
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/moves/Move.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/sql/ObjectsTable.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <folly/coro/BlockingWait.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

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

// Tasks t1 to t4 on hosts h1 and h2, in racks r1 and r2:
// - job j1 holds t1 and t3, j2 holds t2, and t4 has no job;
// - t2 is in both labels;
// - cpu is 2 on t1, 4 on t2 and 1 by default, and memory is 8 on t3 and 16 by
//   default;
// - disk has two values per object, power depends on the object's rack, and
//   routed on how the object's job is routed.
std::shared_ptr<const entities::Universe> buildTasks() {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(
      Members{{"h1", {"t1", "t2"}}, {"h2", {"t3", "t4"}}});
  folly::coro::blockingWait(
      builder.addScope("rack", {{"r1", {"h1"}}, {"r2", {"h2"}}}));
  folly::coro::blockingWait(
      builder.addPartition("job", {{"j1", {"t1", "t3"}}, {"j2", {"t2"}}}));
  folly::coro::blockingWait(
      builder.addPartition("label", {{"a", {"t1", "t2"}}, {"b", {"t2"}}}));
  folly::coro::blockingWait(builder.addObjectDimension(
      "cpu", entities::Map<std::string, double>{{"t1", 2}, {"t2", 4}}, 1));
  folly::coro::blockingWait(builder.addObjectDimension(
      "memory", entities::Map<std::string, double>{{"t3", 8}}, 16));
  folly::coro::blockingWait(builder.addObjectDimension(
      "disk",
      std::vector<entities::Map<entities::ObjectId, double>>{{}, {}},
      std::vector<double>{1, 2}));
  folly::coro::blockingWait(builder.addDynamicObjectDimension(
      "power",
      builder.scopeId("rack"),
      entities::Map<std::string, entities::Map<std::string, double>>{
          {"r1", {{"t1", 10}}}},
      5));
  folly::coro::blockingWait(builder.addRoutingConfig(
      "ring",
      entities::RoutingConfigData{
          .routingConfig = std::make_shared<entities::RoutingConfig>(
              entities::
                  Map<entities::GroupId, std::vector<entities::RoutingRing>>{},
              /*latencyTable=*/nullptr,
              builder.scopeId("rack"),
              builder.partitionId("job"))}));
  folly::coro::blockingWait(builder.addObjectDimension(
      "routed",
      entities::ObjectDimensionData{
          .dimension = std::make_shared<const entities::ObjectDimension>(
              entities::Map<entities::GroupId, double>{},
              /*defaultValue=*/1,
              builder.partitionId("job"),
              builder.routingConfigId("ring"),
              entities::Map<entities::GroupId, double>{},
              /*defaultStaticValue=*/1)}));
  return builder.buildUniverse();
}

TEST(ObjectsTableTest, IsNamedAfterTheObjectType) {
  const auto universe = buildTasks();
  const ObjectsTable table(universe.get());
  EXPECT_EQ(table.getName(), "tasks");
  // Every universe has task_count, which is 1 for each task.
  EXPECT_THAT(
      getColumnNames(table),
      testing::ElementsAre("task", "job", "cpu", "memory", "task_count"));
}

TEST(ObjectsTableTest, SkipsColumnsWithoutOneValuePerObject) {
  const auto universe = buildTasks();
  const auto columns = getColumnNames(ObjectsTable(universe.get()));
  // An overlapping partition, a dimension with two values per object, a
  // dynamic dimension and a routing dimension.
  for (const auto* name : {"label", "disk", "power", "routed"}) {
    EXPECT_THAT(columns, testing::Not(testing::Contains(name))) << name;
  }
}

TEST(ObjectsTableTest, ReadsTheObjectsAndTheirGroups) {
  const auto universe = buildTasks();
  SqlDatabase database;
  database.addTable(std::make_unique<ObjectsTable>(universe.get()));
  auto query = database.prepare("SELECT task, job FROM tasks ORDER BY task");
  EXPECT_EQ(
      readRows(query),
      (Rows{{"t1", "j1"}, {"t2", "j2"}, {"t3", "j1"}, {"t4", "NULL"}}));
}

TEST(ObjectsTableTest, ReadsStaticDimensions) {
  const auto universe = buildTasks();
  SqlDatabase database;
  database.addTable(std::make_unique<ObjectsTable>(universe.get()));
  auto query = database.prepare(
      "SELECT task, cpu, memory, task_count FROM tasks ORDER BY task");
  std::vector<std::tuple<std::string, double, double, double>> rows;
  query.forEachRow([&](std::span<const SqlValue> row) {
    rows.emplace_back(
        std::get<std::string_view>(row[0]),
        std::get<double>(row[1]),
        std::get<double>(row[2]),
        std::get<double>(row[3]));
  });
  EXPECT_EQ(
      rows,
      (std::vector<std::tuple<std::string, double, double, double>>{
          {"t1", 2, 16, 1},
          {"t2", 4, 16, 1},
          {"t3", 1, 8, 1},
          {"t4", 1, 16, 1},
      }));

  auto filtered =
      database.prepare("SELECT task FROM tasks WHERE cpu > 1 ORDER BY task");
  EXPECT_EQ(readRows(filtered), (Rows{{"t1"}, {"t2"}}));
}

TEST(ObjectsTableTest, HasOneRowPerObjectAtItsId) {
  const auto universe = buildTasks();
  const ObjectsTable table(universe.get());
  EXPECT_EQ(table.getRowCount(), 4);
  for (const auto* task : {"t1", "t2", "t3", "t4"}) {
    EXPECT_EQ(
        std::get<std::string_view>(table.getValue(
            universe->getObjectId(task).asIndex(), /*column=*/0)),
        task);
  }
}

TEST(ObjectsTableTest, RejectsColumnsWithTheSameName) {
  const auto expectRejected = [](const std::string& partition,
                                 const std::string& dimension,
                                 const std::string& name) {
    entities::tests::UniverseBuilderTestUtils builder("task", "host");
    builder.setInitialAssignment(Members{{"h1", {"t1"}}});
    folly::coro::blockingWait(
        builder.addPartition(partition, {{"g1", {"t1"}}}));
    folly::coro::blockingWait(builder.addObjectDimension(
        dimension, entities::Map<std::string, double>{}, 1));
    const auto universe = builder.buildUniverse();
    SqlDatabase database;
    EXPECT_THAT(
        [&] {
          database.addTable(std::make_unique<ObjectsTable>(universe.get()));
        },
        testing::ThrowsMessage<std::invalid_argument>(
            testing::HasSubstr("two columns named " + name)));
  };
  expectRejected(/*partition=*/"Task", /*dimension=*/"cpu", "task");
  expectRejected(/*partition=*/"job", /*dimension=*/"JOB", "job");
}

TEST(ObjectsTableTest, RejectsCellsOutsideTheTable) {
  const auto universe = buildTasks();
  const ObjectsTable table(universe.get());
  EXPECT_THROW(table.getValue(/*row=*/4, /*column=*/0), std::out_of_range);
  EXPECT_THROW(table.getValue(/*row=*/0, /*column=*/5), std::out_of_range);
}

TEST(ObjectsTableTest, ChangesNoRows) {
  const auto universe = buildTasks();
  MoveSet moves;
  moves.insert(Move(
      universe->getObjectId("t1"),
      universe->getContainerId("h1"),
      universe->getContainerId("h2")));
  EXPECT_THAT(
      ObjectsTable(universe.get()).getChangedRows(moves), testing::IsEmpty());
}

} // namespace

} // namespace facebook::rebalancer::tests
