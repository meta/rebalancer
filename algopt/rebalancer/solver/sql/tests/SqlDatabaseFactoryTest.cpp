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
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"
#include "algopt/rebalancer/solver/sql/SqlDatabaseFactory.h"
#include "algopt/rebalancer/solver/utils/Assignment.h"

#include <fmt/format.h>
#include <folly/coro/BlockingWait.h>
#include <folly/Overload.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <cstdint>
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

// Reads every row, with "NULL" for NULL and numbers as text.
Rows readRows(SqlQuery& query) {
  Rows rows;
  query.forEachRow([&](std::span<const SqlValue> row) {
    auto& values = rows.emplace_back();
    for (const auto& value : row) {
      values.push_back(
          std::visit(
              folly::overload(
                  [](std::monostate) -> std::string { return "NULL"; },
                  [](std::int64_t number) { return fmt::format("{}", number); },
                  [](double number) { return fmt::format("{}", number); },
                  [](std::string_view text) { return std::string(text); }),
              value));
    }
  });
  return rows;
}

// Tasks t1 to t5 on hosts h1 to h4, read from the live `assignment_`:
// - h1 holds t1 and t2, h2 holds t3, h3 holds t4 and t5, and h4 is empty;
// - rack r1 holds h1 and h2, and r2 holds h3 and h4; zone z1 holds h1 to h3,
//   and z2 holds h4;
// - job j1 holds t1 and t2, j2 holds t3 and t4, and t5 has no job;
// - t1 is in both labels, and heat depends on the task's rack;
// - tasks need cpu 2 (t1), 3 (t2), 4 (t3), 3 (t5) or 1 (t4), and hosts have cpu
//   8 (h1, h3), 4 (h2) or 2 (h4);
// - racks have power 100 (r1) or 50 (r2).
class SqlDatabaseFactoryTest
    : public testing::Test,
      public entities::tests::UniverseBuilderTestUtils {
 protected:
  SqlDatabaseFactoryTest() : UniverseBuilderTestUtils("task", "host") {
    setInitialAssignment(
        Members{
            {"h1", {"t1", "t2"}},
            {"h2", {"t3"}},
            {"h3", {"t4", "t5"}},
            {"h4", {}}});
    folly::coro::blockingWait(
        addScope("rack", {{"r1", {"h1", "h2"}}, {"r2", {"h3", "h4"}}}));
    folly::coro::blockingWait(
        addScope("zone", {{"z1", {"h1", "h2", "h3"}}, {"z2", {"h4"}}}));
    folly::coro::blockingWait(
        addPartition("job", {{"j1", {"t1", "t2"}}, {"j2", {"t3", "t4"}}}));
    folly::coro::blockingWait(
        addPartition("label", {{"a", {"t1"}}, {"b", {"t1"}}}));
    folly::coro::blockingWait(addObjectDimension(
        "cpu",
        entities::Map<std::string, double>{
            {"t1", 2}, {"t2", 3}, {"t3", 4}, {"t5", 3}},
        1));
    folly::coro::blockingWait(addScopeDimension(
        "cpu", scopeId("host"), {{"h1", 8}, {"h2", 4}, {"h3", 8}}, 2));
    folly::coro::blockingWait(
        addScopeDimension("power", scopeId("rack"), {{"r1", 100}}, 50));
    folly::coro::blockingWait(addDynamicObjectDimension(
        "heat",
        scopeId("rack"),
        entities::Map<std::string, entities::Map<std::string, double>>{
            {"r1", {{"t1", 5}}}},
        1));
    buildUniverse();
    assignment_ =
        Assignment(getUniverse().getContainers().getInitialAssignment());
    database_ = makeSqlDatabase(
        &getUniverse(), [&assignment = assignment_](entities::ObjectId object) {
          return assignment.getContainer(object);
        });
  }

  Rows query(std::string_view sql) {
    auto prepared = database_->prepare(sql);
    return readRows(prepared);
  }

  void expectInvalid(std::string_view sql, const std::string& message) {
    EXPECT_THAT(
        [&] { database_->prepare(sql); },
        testing::ThrowsMessage<std::invalid_argument>(
            testing::HasSubstr(message)))
        << sql;
  }

  Assignment assignment_;
  std::unique_ptr<SqlDatabase> database_;
};

TEST_F(SqlDatabaseFactoryTest, HasATableForEachKindOfEntity) {
  EXPECT_EQ(
      query(
          "SELECT (SELECT COUNT(*) FROM assignment), "
          "(SELECT COUNT(*) FROM tasks), (SELECT COUNT(*) FROM hosts), "
          "(SELECT COUNT(*) FROM racks), (SELECT COUNT(*) FROM zones)"),
      (Rows{{"5", "5", "4", "2", "2"}}));
  // hosts is the containers table, which has the scope columns.
  EXPECT_NO_THROW(
      database_->prepare("SELECT host, rack, zone, cpu FROM hosts"));
}

TEST_F(SqlDatabaseFactoryTest, JoinsTheAssignmentWithTheObjects) {
  // The cpu that the tasks of each host need.
  EXPECT_EQ(
      query(
          "SELECT a.host, SUM(t.cpu) FROM assignment a "
          "JOIN tasks t ON t.task = a.task GROUP BY a.host ORDER BY a.host"),
      (Rows{{"h1", "5"}, {"h2", "4"}, {"h3", "4"}}));
}

TEST_F(SqlDatabaseFactoryTest, JoinsEveryContainerWithItsObjects) {
  // The free cpu of each host, empty or not.
  EXPECT_EQ(
      query(
          "SELECT h.host, h.cpu - COALESCE(SUM(t.cpu), 0) FROM hosts h "
          "LEFT JOIN assignment a ON a.host = h.host "
          "LEFT JOIN tasks t ON t.task = a.task "
          "GROUP BY h.host ORDER BY h.host"),
      (Rows{{"h1", "3"}, {"h2", "0"}, {"h3", "4"}, {"h4", "2"}}));
}

TEST_F(SqlDatabaseFactoryTest, JoinsScopeTables) {
  EXPECT_EQ(
      query(
          "SELECT a.task, r.power, z.zone FROM assignment a "
          "JOIN racks r ON r.rack = a.rack JOIN zones z ON z.zone = a.zone "
          "ORDER BY a.task"),
      (Rows{
          {"t1", "100", "z1"},
          {"t2", "100", "z1"},
          {"t3", "100", "z1"},
          {"t4", "50", "z1"},
          {"t5", "50", "z1"},
      }));
}

TEST_F(SqlDatabaseFactoryTest, RunsSubqueries) {
  // The tasks of the host with the most cpu: h1 and h3 tie, and h1 comes
  // first.
  EXPECT_EQ(
      query(
          "SELECT task FROM assignment WHERE host = "
          "(SELECT host FROM hosts ORDER BY cpu DESC, host LIMIT 1) "
          "ORDER BY task"),
      (Rows{{"t1"}, {"t2"}}));
  // The hosts in racks with more than 60 power.
  EXPECT_EQ(
      query(
          "SELECT host FROM hosts WHERE rack IN "
          "(SELECT rack FROM racks WHERE power > 60) ORDER BY host"),
      (Rows{{"h1"}, {"h2"}}));
  // The tasks with a task of the same job in another rack.
  EXPECT_EQ(
      query(
          "SELECT a.task FROM assignment a WHERE EXISTS (SELECT 1 FROM "
          "assignment b WHERE b.job = a.job AND b.rack != a.rack) "
          "ORDER BY a.task"),
      (Rows{{"t3"}, {"t4"}}));
}

TEST_F(SqlDatabaseFactoryTest, RunsCommonTableExpressionsAndWindowFunctions) {
  EXPECT_EQ(
      query(
          "WITH load AS (SELECT a.host, SUM(t.cpu) AS cpu FROM assignment a "
          "JOIN tasks t ON t.task = a.task GROUP BY a.host) "
          "SELECT host, cpu, RANK() OVER (ORDER BY cpu DESC) FROM load "
          "ORDER BY host"),
      (Rows{{"h1", "5", "1"}, {"h2", "4", "2"}, {"h3", "4", "2"}}));
}

TEST_F(SqlDatabaseFactoryTest, RunsAMoveQueryForTheHotContainer) {
  // Moves each task of the hot host to another host of its rack with enough
  // free cpu.
  auto moves = database_->prepare(
      "SELECT a.task, h.host FROM assignment a "
      "JOIN tasks t ON t.task = a.task "
      "JOIN hosts h ON h.rack = a.rack AND h.host != a.host "
      "WHERE a.host = :hot_host AND h.cpu - (SELECT COALESCE(SUM(t2.cpu), 0) "
      "FROM assignment a2 JOIN tasks t2 ON t2.task = a2.task "
      "WHERE a2.host = h.host) >= t.cpu "
      "ORDER BY a.task, h.host");
  // h4 has 2 free cpu, enough for t4 but not for t5.
  moves.setParameter(":hot_host", "h3");
  EXPECT_EQ(readRows(moves), (Rows{{"t4", "h4"}}));
  // h2 has no free cpu.
  moves.setParameter(":hot_host", "h1");
  EXPECT_THAT(readRows(moves), testing::IsEmpty());
}

TEST_F(SqlDatabaseFactoryTest, ReadsTheLiveAssignmentInJoins) {
  auto tasksPerHost = database_->prepare(
      "SELECT h.host, COUNT(a.task) FROM hosts h "
      "LEFT JOIN assignment a ON a.host = h.host "
      "GROUP BY h.host ORDER BY h.host");
  EXPECT_EQ(
      readRows(tasksPerHost),
      (Rows{{"h1", "2"}, {"h2", "1"}, {"h3", "2"}, {"h4", "0"}}));

  assignment_.moveTo(object("t5"), container("h4"));
  MoveSet moves;
  moves.insert(Move(object("t5"), container("h3"), container("h4")));
  database_->update(moves);
  EXPECT_EQ(
      readRows(tasksPerHost),
      (Rows{{"h1", "2"}, {"h2", "1"}, {"h3", "1"}, {"h4", "1"}}));
}

TEST_F(SqlDatabaseFactoryTest, RejectsInvalidQueries) {
  expectInvalid("SELEC task FROM tasks", "syntax error");
  expectInvalid("SELECT * FROM servers", "no such table: servers");
  // power is a rack's, not a host's.
  expectInvalid("SELECT power FROM hosts", "no such column: power");
  // Both hosts and tasks have cpu.
  expectInvalid(
      "SELECT cpu FROM hosts JOIN tasks", "ambiguous column name: cpu");
  // label's groups overlap, and heat depends on the task's rack.
  expectInvalid("SELECT label FROM tasks", "no such column: label");
  expectInvalid("SELECT heat FROM tasks", "no such column: heat");
  // Double quotes name columns, not strings.
  expectInvalid(
      "SELECT host FROM hosts WHERE rack = \"r1\"", "no such column: r1");
  expectInvalid("SELECT nope(task) FROM tasks", "no such function: nope");
  expectInvalid("SELECT task FROM tasks WHERE task = ?", "must be named");
  expectInvalid("SELECT 1; SELECT 2", "single statement");
  expectInvalid("DELETE FROM tasks", "table tasks may not be modified");
  expectInvalid("UPDATE hosts SET cpu = 1", "table hosts may not be modified");
  expectInvalid("CREATE TABLE t(x)", "not authorized");
}

} // namespace

} // namespace facebook::rebalancer::tests
