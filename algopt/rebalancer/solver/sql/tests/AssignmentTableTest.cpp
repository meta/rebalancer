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

#include "algopt/rebalancer/entities/Containers.h"
#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/entities/Map.h"
#include "algopt/rebalancer/entities/tests/UniverseBuilderTestUtils.h"
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/moves/Move.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/sql/AssignmentTable.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"
#include "algopt/rebalancer/solver/utils/Assignment.h"

#include <folly/coro/BlockingWait.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <functional>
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

// The containers of `universe`'s initial assignment.
std::function<entities::ContainerId(entities::ObjectId)> getInitialContainer(
    const entities::Universe& universe) {
  const auto assignment = std::make_shared<const Assignment>(
      universe.getContainers().getInitialAssignment());
  return [assignment](entities::ObjectId object) {
    return assignment->getContainer(object);
  };
}

std::vector<std::string> getColumnNames(const SqlTable& table) {
  std::vector<std::string> names;
  for (const auto& column : table.getColumns()) {
    names.push_back(column.name);
  }
  return names;
}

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

TEST(AssignmentTableTest, NamesItsColumnsAfterTheProblem) {
  const auto universe = buildUniverse(
      /*partitionNames=*/{"label", "job"},
      /*scopeNames=*/{"zone", "rack"});
  const AssignmentTable table(*universe, getInitialContainer(*universe));
  EXPECT_EQ(table.getName(), "assignment");
  EXPECT_THAT(
      getColumnNames(table),
      testing::ElementsAre("task", "host", "job", "label", "rack", "zone"));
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
      getColumnNames(
          AssignmentTable(*universe, getInitialContainer(*universe))),
      testing::ElementsAre("task", "host", "job"));
}

TEST(AssignmentTableTest, RejectsColumnsWithTheSameName) {
  const auto expectRejected = [](const std::vector<std::string>& partitionNames,
                                 const std::vector<std::string>& scopeNames,
                                 const std::string& name) {
    const auto universe = buildUniverse(partitionNames, scopeNames);
    SqlDatabase database;
    EXPECT_THAT(
        [&] {
          database.addTable(
              std::make_unique<AssignmentTable>(
                  *universe, getInitialContainer(*universe)));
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
  database.addTable(
      std::make_unique<AssignmentTable>(
          *universe, getInitialContainer(*universe)));
  auto query = database.prepare(
      "SELECT task, \"my \"\"odd\"\" job\", \"rack-row\" FROM assignment");
  EXPECT_EQ(readRows(query), (Rows{{"t1", "g1", "i1"}}));
}

TEST(AssignmentTableTest, HasNoRowsWithoutObjects) {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  builder.setInitialAssignment(Members{{"h1", {}}});
  const auto universe = builder.buildUniverse();
  SqlDatabase database;
  database.addTable(
      std::make_unique<AssignmentTable>(
          *universe, getInitialContainer(*universe)));
  auto query = database.prepare("SELECT * FROM assignment");
  EXPECT_THAT(readRows(query), testing::IsEmpty());
}

// Tasks t1 to t4 on hosts h1 to h4, read from the live `assignment_`:
// - h1 holds t1 and t2, h2 holds t3, h3 holds t4, and h4 is empty;
// - job j1 holds t1 and t3, j2 holds t2, and t4 has no job;
// - t2 is in both labels, so `label` has no column;
// - zone z1 holds h1, h2 and h3, and rack r1 holds h1 and h2.
class AssignmentTableRowsTest
    : public testing::Test,
      public entities::tests::UniverseBuilderTestUtils {
 protected:
  AssignmentTableRowsTest() : UniverseBuilderTestUtils("task", "host") {
    setInitialAssignment(
        Members{
            {"h1", {"t1", "t2"}}, {"h2", {"t3"}}, {"h3", {"t4"}}, {"h4", {}}});
    folly::coro::blockingWait(
        addPartition("job", {{"j1", {"t1", "t3"}}, {"j2", {"t2"}}}));
    folly::coro::blockingWait(
        addPartition("label", {{"a", {"t1", "t2"}}, {"b", {"t2"}}}));
    folly::coro::blockingWait(addScope("zone", {{"z1", {"h1", "h2", "h3"}}}));
    folly::coro::blockingWait(addScope("rack", {{"r1", {"h1", "h2"}}}));
    buildUniverse();
    assignment_ =
        Assignment(getUniverse().getContainers().getInitialAssignment());
    auto table = std::make_unique<AssignmentTable>(
        getUniverse(), [&assignment = assignment_](entities::ObjectId object) {
          return assignment.getContainer(object);
        });
    table_ = table.get();
    database_.addTable(std::move(table));
  }

  Assignment assignment_;
  // Owned by database_.
  const AssignmentTable* table_ = nullptr;
  SqlDatabase database_;
};

TEST_F(AssignmentTableRowsTest, HasOneRowPerObjectAtItsId) {
  EXPECT_EQ(table_->getRowCount(), 4);
  for (const auto* task : {"t1", "t2", "t3", "t4"}) {
    EXPECT_EQ(
        std::get<std::string_view>(
            table_->getValue(object(task).asIndex(), /*column=*/0)),
        task);
  }
}

TEST_F(AssignmentTableRowsTest, ReadsTheAssignment) {
  EXPECT_THAT(
      getColumnNames(*table_),
      testing::ElementsAre("task", "host", "job", "rack", "zone"));
  auto query = database_.prepare("SELECT * FROM assignment ORDER BY task");
  EXPECT_EQ(
      readRows(query),
      (Rows{
          {"t1", "h1", "j1", "r1", "z1"},
          {"t2", "h1", "j2", "r1", "z1"},
          {"t3", "h2", "j1", "r1", "z1"},
          {"t4", "h3", "NULL", "NULL", "z1"},
      }));
}

TEST_F(AssignmentTableRowsTest, ReadsTheAssignmentAfterItChanges) {
  auto query = database_.prepare(
      "SELECT task, host, job, rack, zone FROM assignment "
      "WHERE task IN ('t1', 't3') ORDER BY task");
  EXPECT_EQ(
      readRows(query),
      (Rows{{"t1", "h1", "j1", "r1", "z1"}, {"t3", "h2", "j1", "r1", "z1"}}));

  // h3 is in no rack, and h4 in no rack or zone. Groups don't move.
  assignment_.moveTo(object("t1"), container("h4"));
  assignment_.moveTo(object("t3"), container("h3"));
  EXPECT_EQ(
      readRows(query),
      (Rows{
          {"t1", "h4", "j1", "NULL", "NULL"},
          {"t3", "h3", "j1", "NULL", "z1"},
      }));
}

TEST_F(AssignmentTableRowsTest, ChangesTheRowsOfMovedObjects) {
  MoveSet swap;
  swap.insert(Move(object("t1"), container("h1"), container("h2")));
  swap.insert(Move(object("t3"), container("h2"), container("h1")));
  EXPECT_THAT(
      table_->getChangedRows(swap),
      testing::ElementsAre(object("t1").asIndex(), object("t3").asIndex()));
}

TEST_F(AssignmentTableRowsTest, RejectsCellsOutsideTheTable) {
  EXPECT_THROW(table_->getValue(/*row=*/4, /*column=*/0), std::out_of_range);
  EXPECT_THROW(table_->getValue(/*row=*/0, /*column=*/5), std::out_of_range);
}

} // namespace

} // namespace facebook::rebalancer::tests
