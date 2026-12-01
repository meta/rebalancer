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
#include "algopt/rebalancer/solver/sql/AssignmentTable.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <folly/coro/BlockingWait.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

namespace facebook::rebalancer::tests {

namespace {

using Members = entities::Map<std::string, std::vector<std::string>>;

// A universe with task t1 on host h1, in one group of each partition and one
// item of each scope.
std::shared_ptr<const entities::Universe> buildUniverse(
    const std::vector<std::string>& partitionNames,
    const std::vector<std::string>& scopeNames) {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(Members{{"h1", {"t1"}}});
  for (const auto& name : partitionNames) {
    folly::coro::blockingWait(builder.addPartition(name, {{"g1", {"t1"}}}));
  }
  for (const auto& name : scopeNames) {
    folly::coro::blockingWait(builder.addScope(name, {{"i1", {"h1"}}}));
  }
  return builder.buildUniverse();
}

std::vector<std::string> getColumnNames(const SqlTable& table) {
  std::vector<std::string> names;
  for (const auto& column : table.getColumns()) {
    names.push_back(column.name);
  }
  return names;
}

TEST(AssignmentTableTest, NamesItsColumnsAfterTheProblem) {
  const auto universe = buildUniverse(
      /*partitionNames=*/{"label", "job"},
      /*scopeNames=*/{"zone", "rack"});
  const AssignmentTable table(*universe);
  EXPECT_EQ(table.getName(), "assignment");
  EXPECT_THAT(
      getColumnNames(table),
      testing::ElementsAre("task", "host", "job", "label", "rack", "zone"));
  EXPECT_EQ(table.getRowCount(), 0);
}

TEST(AssignmentTableTest, SkipsPartitionsWhoseGroupsOverlap) {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(Members{{"h1", {"t1", "t2"}}});
  // t1 is in both labels.
  folly::coro::blockingWait(
      builder.addPartition("label", {{"a", {"t1"}}, {"b", {"t1", "t2"}}}));
  folly::coro::blockingWait(
      builder.addPartition("job", {{"j1", {"t1"}}, {"j2", {"t2"}}}));
  const auto universe = builder.buildUniverse();
  EXPECT_THAT(
      getColumnNames(AssignmentTable(*universe)),
      testing::ElementsAre("task", "host", "job"));
}

TEST(AssignmentTableTest, CanBeQueried) {
  const auto universe = buildUniverse(
      /*partitionNames=*/{"job"},
      /*scopeNames=*/{"rack"});
  SqlDatabase database;
  database.addTable(std::make_unique<AssignmentTable>(*universe));
  auto query = database.prepare(
      "SELECT task, 'h2', job FROM assignment "
      "WHERE host = :hot_host AND rack = 'r1'");
  EXPECT_EQ(query.getColumnCount(), 3);
  int rowCount = 0;
  query.forEachRow([&](std::span<const SqlValue> /*row*/) { ++rowCount; });
  EXPECT_EQ(rowCount, 0);
}

TEST(AssignmentTableTest, RejectsColumnsWithTheSameName) {
  const auto expectRejected = [](const std::vector<std::string>& partitionNames,
                                 const std::vector<std::string>& scopeNames,
                                 const std::string& name) {
    const auto universe = buildUniverse(partitionNames, scopeNames);
    SqlDatabase database;
    EXPECT_THAT(
        [&] {
          database.addTable(std::make_unique<AssignmentTable>(*universe));
        },
        testing::ThrowsMessage<std::invalid_argument>(
            testing::HasSubstr("two columns named " + name)));
  };
  expectRejected({"Task"}, {}, "task");
  expectRejected({}, {"HOST"}, "host");
  expectRejected({"rack"}, {"rack"}, "rack");
}

TEST(AssignmentTableTest, QuotesNames) {
  const auto universe = buildUniverse(
      /*partitionNames=*/{"my \"odd\" job"},
      /*scopeNames=*/{"rack-row"});
  SqlDatabase database;
  database.addTable(std::make_unique<AssignmentTable>(*universe));
  EXPECT_NO_THROW(database.prepare(
      "SELECT task, \"my \"\"odd\"\" job\", \"rack-row\" FROM assignment"));
}

} // namespace

} // namespace facebook::rebalancer::tests
