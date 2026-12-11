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
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/expressions/Operators.h"
#include "algopt/rebalancer/solver/moves/InvalidMoveFilter.h"
#include "algopt/rebalancer/solver/moves/Move.h"
#include "algopt/rebalancer/solver/moves/MoveResult.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/moves/SingleMoveType.h"
#include "algopt/rebalancer/solver/moves/SqlMoveType.h"
#include "algopt/rebalancer/solver/moves/tests/MoveTestBase.h"
#include "algopt/rebalancer/solver/solvers/LocalSearchSolver.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"
#include "algopt/rebalancer/solver/sql/SqlTable.h"

#include <folly/coro/GtestHelpers.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <limits>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace facebook::rebalancer::packer::tests {

namespace {

class SqlMoveTypeTest : public MoveTestBase {
 protected:
  SqlMoveTypeTest() : MoveTestBase("task", "host") {}

  // task1 and task2 are on host1, task3 on host2 and task4 on host3. The
  // objective adds up the values of the tasks on host1 and host2, and the value
  // of task i is i, or -i when `negateValues`. The invalid move filter rejects
  // `invalidMoves`, as (task, host) numbers.
  folly::coro::Task<void> createProblem(
      bool negateValues = false,
      const std::vector<std::pair<int, int>>& invalidMoves = {}) {
    setInitialAssignment(
        entities::Map<std::string, std::vector<std::string>>{
            {"host1", {"task1", "task2"}},
            {"host2", {"task3"}},
            {"host3", {"task4"}}});
    const auto universe = buildUniverse();
    std::unique_ptr<InvalidMoveFilter> invalidMoveFilter;
    if (!invalidMoves.empty()) {
      invalidMoveFilter = std::make_unique<InvalidMoveFilter>(
          /*numObjects=*/4, /*numContainers=*/3);
      for (const auto& [task, host] : invalidMoves) {
        invalidMoveFilter->markInvalid({object(task)}, container(host));
      }
    }
    MoveTestBase::createProblem(
        /*objectiveTuple=*/{makeObjectLookup(
            makeAllUnequalObjectVector(4, negateValues),
            {container(1), container(2)})},
        /*constraint=*/const_expr(0, *universe),
        /*higherPriorityObjConfig=*/std::nullopt,
        /*nonAcceptingContainers=*/{},
        std::move(invalidMoveFilter));
    co_return;
  }

  // Like createProblem(), but with an empty host4, the only host whose tasks
  // the objective doesn't add up. With `host4Capacity`, a constraint keeps the
  // values of host4's tasks within it.
  folly::coro::Task<void> createProblemWithAnEmptyHost(
      std::optional<double> host4Capacity = std::nullopt) {
    setInitialAssignment(
        entities::Map<std::string, std::vector<std::string>>{
            {"host1", {"task1", "task2"}},
            {"host2", {"task3"}},
            {"host3", {"task4"}},
            {"host4", {}}});
    const auto universe = buildUniverse();
    auto constraint = const_expr(0, *universe);
    if (host4Capacity.has_value()) {
      constraint =
          max(makeObjectLookup(makeAllUnequalObjectVector(4), {container(4)}) -
                  *host4Capacity,
              0.0);
    }
    MoveTestBase::createProblem(
        /*objectiveTuple=*/{makeObjectLookup(
            makeAllUnequalObjectVector(4),
            {container(1), container(2), container(3)})},
        std::move(constraint));
    co_return;
  }

  MoveResult findBestMove(
      std::string_view query,
      int hotContainer,
      double timeLimit = std::numeric_limits<double>::max(),
      int maxImprovingBatches = 1) {
    interface::SqlMoveTypeSpec spec;
    spec.query() = query;
    spec.maxImprovingBatches() = maxImprovingBatches;
    SqlMoveType moveType(
        interface::LocalSearchSolverSpec(), spec, getProblem());
    return moveType.findBestMove(
        getMovesEvaluator(),
        container(hotContainer),
        getMoveStatsAggregator(),
        getEmptySearchHints(),
        timeLimit);
  }

  bool isBetter(const MoveResult& result) const {
    return result.isBetter(getUniverse().getPrecision());
  }
};

constexpr std::string_view kSingleMovesQuery =
    "SELECT a.task, h.host FROM assignment a JOIN hosts h ON h.host != a.host "
    "WHERE a.host = :hot_host";

CO_TEST_F(SqlMoveTypeTest, PicksTheBestMoveLikeSingle) {
  co_await createProblem();
  const auto result = findBestMove(kSingleMovesQuery, /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(2), container(1), container(3))}, result.getMoveSet());

  auto single = SingleMoveType(
      interface::LocalSearchSolverSpec(), interface::SingleMoveTypeSpec());
  const auto singleResult = single.findBestMove(
      getMovesEvaluator(),
      container(1),
      getMoveStatsAggregator(),
      getEmptySearchHints(),
      std::numeric_limits<double>::max());
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(2), container(1), container(3))}, singleResult.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, MovesIntoEmptyContainers) {
  co_await createProblemWithAnEmptyHost();
  const auto result = findBestMove(kSingleMovesQuery, /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(2), container(1), container(4))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, EvaluatesAMoveSetAsAWhole) {
  co_await createProblem(/*negateValues=*/true);
  // Alone, task1 leaving host1 makes the sum worse; with task4 taking its
  // place, the sum improves.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task1', 'host3', 'alone'), "
      "('task1', 'host3', 'swap'), ('task4', 'host1', 'swap'))",
      /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      (std::vector<Move>{
          Move(object(1), container(1), container(3)),
          Move(object(4), container(3), container(1))}),
      result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, ReadsTheHotContainer) {
  co_await createProblem();
  const auto result = findBestMove(
      "SELECT task, 'host3' FROM assignment WHERE host = :hot_host",
      /*hotContainer=*/2);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(3), container(2), container(3))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, SolvesWithLocalSearch) {
  co_await createProblem();
  // Two SQL move types, which share the problem's database.
  interface::LocalSearchSolverSpec spec;
  for (const auto query :
       {kSingleMovesQuery,
        std::string_view(
            "SELECT task, 'host3' FROM assignment "
            "WHERE host = :hot_host AND host != 'host3'")}) {
    interface::SqlMoveTypeSpec sqlSpec;
    sqlSpec.query() = query;
    spec.moveTypeList()->emplace_back().set_sqlMoveTypeSpec(std::move(sqlSpec));
  }
  EXPECT_TRUE(LocalSearchSolver(spec).solve(getProblem()));
  for (const auto task : {1, 2, 3, 4}) {
    EXPECT_EQ(getProblem().assignment.getContainer(object(task)), container(3));
  }
}

CO_TEST_F(SqlMoveTypeTest, ReadsTheStateAfterAnApply) {
  co_await createProblem();
  interface::SqlMoveTypeSpec spec;
  spec.query() = kSingleMovesQuery;
  SqlMoveType moveType(interface::LocalSearchSolverSpec(), spec, getProblem());
  const auto findBest = [&] {
    return moveType.findBestMove(
        getMovesEvaluator(),
        container(1),
        getMoveStatsAggregator(),
        getEmptySearchHints(),
        std::numeric_limits<double>::max());
  };

  getMovesEvaluator().tryApply(findBest());
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(1), container(1), container(3))}, findBest().getMoveSet());
}

// The tasks of the rows of `query`, which returns them first.
std::vector<std::string> readTasks(SqlQuery& query) {
  std::vector<std::string> tasks;
  query.forEachRow([&](std::span<const SqlValue> row) {
    tasks.emplace_back(std::get<std::string_view>(row[0]));
  });
  return tasks;
}

CO_TEST_F(SqlMoveTypeTest, KeepsTheProblemsIndexesUpToDate) {
  co_await createProblem();
  auto& database = getProblem().getSqlDatabase();
  auto query =
      database.prepare("SELECT task FROM assignment WHERE host = :host");
  database.buildIndexes();
  MoveSet moves;
  moves.insert(Move(object(2), container(1), container(3)));
  getProblem().apply(moves.getChangeSet());

  query.setParameter(":host", std::string_view("host3"));
  EXPECT_THAT(
      readTasks(query), testing::UnorderedElementsAre("task2", "task4"));
}

CO_TEST_F(SqlMoveTypeTest, KeepsTheProblemsIndexesThroughRejectedApplies) {
  co_await createProblem();
  auto& database = getProblem().getSqlDatabase();
  auto query =
      database.prepare("SELECT task FROM assignment WHERE host = :host");
  database.buildIndexes();
  MoveSet moves;
  moves.insert(Move(object(2), container(1), container(3)));
  EXPECT_EQ(
      getProblem().tryApply(
          moves.getChangeSet(),
          [] { return ApplyStatus::VIOLATES_CONSTRAINT; }),
      ApplyStatus::VIOLATES_CONSTRAINT);

  query.setParameter(":host", std::string_view("host1"));
  EXPECT_THAT(
      readTasks(query), testing::UnorderedElementsAre("task1", "task2"));
}

CO_TEST_F(SqlMoveTypeTest, StopsAtTheFirstBatchThatImproves) {
  co_await createProblem();
  // The second batch improves more, but isn't read: its unknown task would
  // throw.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task1', 'host3', NULL, 1), "
      "('task2', 'host3', NULL, 2), ('task9', 'host3', NULL, 2))",
      /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(1), container(1), container(3))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, ReadsTheNextBatchWhenOneDoesntImprove) {
  co_await createProblem();
  // Moving task1 to host2 leaves the sum as it is.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task1', 'host2', NULL, 1), ('task2', 'host3', NULL, 2))",
      /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(2), container(1), container(3))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, ReturnsTheBestMoveSetWhenNoBatchImproves) {
  co_await createProblem(/*negateValues=*/true);
  // Both moves make the sum worse: task1 leaving host1 by 1, task2 by 2.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task2', 'host3', NULL, 1), ('task1', 'host3', NULL, 2))",
      /*hotContainer=*/1);
  EXPECT_FALSE(isBetter(result));
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(1), container(1), container(3))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, AccumulatesImprovingBatches) {
  co_await createProblem();
  // Every batch improves the sum. The first two are accumulated, and the second
  // row of the third, whose unknown task would throw, isn't read.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task1', 'host3', NULL, 1), ('task2', 'host3', NULL, 2), "
      "('task3', 'host3', NULL, 3), ('task9', 'host3', NULL, 3))",
      /*hotContainer=*/1,
      /*timeLimit=*/std::numeric_limits<double>::max(),
      /*maxImprovingBatches=*/2);
  REBALANCER_EXPECT_EQ_MOVESETS(
      (std::vector<Move>{
          Move(object(1), container(1), container(3)),
          Move(object(2), container(1), container(3))}),
      result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, SkipsMoveSetsThatMoveAnObjectAgain) {
  co_await createProblem();
  // In the second batch, the swap would improve the sum most, but it moves
  // task1 again.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task1', 'host3', NULL, 1), "
      "('task1', 'host2', 'swap', 2), ('task3', 'host3', 'swap', 2), "
      "('task2', 'host3', 'single', 2))",
      /*hotContainer=*/1,
      /*timeLimit=*/std::numeric_limits<double>::max(),
      /*maxImprovingBatches=*/2);
  REBALANCER_EXPECT_EQ_MOVESETS(
      (std::vector<Move>{
          Move(object(1), container(1), container(3)),
          Move(object(2), container(1), container(3))}),
      result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, AccumulatesOnlyWhatImprovesTogether) {
  co_await createProblemWithAnEmptyHost(/*host4Capacity=*/3);
  // Alone, task3 fits on host4, but not with task2. task1 does.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task2', 'host4', NULL, 1), ('task3', 'host4', NULL, 2), "
      "('task1', 'host4', NULL, 3))",
      /*hotContainer=*/1,
      /*timeLimit=*/std::numeric_limits<double>::max(),
      /*maxImprovingBatches=*/3);
  REBALANCER_EXPECT_EQ_MOVESETS(
      (std::vector<Move>{
          Move(object(2), container(1), container(4)),
          Move(object(1), container(1), container(4))}),
      result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, NeedsAtLeastOneImprovingBatch) {
  co_await createProblem();
  EXPECT_THAT(
      [&] {
        findBestMove(
            kSingleMovesQuery,
            /*hotContainer=*/1,
            /*timeLimit=*/std::numeric_limits<double>::max(),
            /*maxImprovingBatches=*/0);
      },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("at least 1")));
}

CO_TEST_F(SqlMoveTypeTest, LeavesFixedObjects) {
  co_await createProblem();
  getProblem().fixed_objects.insert(object(2));
  const auto result = findBestMove(kSingleMovesQuery, /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(1), container(1), container(3))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, DropsWholeMoveSetsAndBatches) {
  co_await createProblem();
  getProblem().fixed_objects.insert(object(4));
  // The swap moves the fixed task4, so its batch has nothing left to evaluate.
  const auto result = findBestMove(
      "SELECT * FROM (VALUES "
      "('task2', 'host3', 'swap', 1), ('task4', 'host1', 'swap', 1), "
      "('task1', 'host3', NULL, 2))",
      /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(1), container(1), container(3))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, LeavesContainersThatAcceptNone) {
  co_await createProblemWithAnEmptyHost();
  getProblem().not_accepting_containers.insert(container(4));
  const auto result = findBestMove(kSingleMovesQuery, /*hotContainer=*/1);
  EXPECT_FALSE(isBetter(result));
  for (const auto& move : result.getMoveSet()) {
    EXPECT_NE(move.getDestinationContainer(), container(4));
  }
}

CO_TEST_F(SqlMoveTypeTest, LeavesMovesThatTheInvalidMoveFilterRejects) {
  co_await createProblem(
      /*negateValues=*/false, /*invalidMoves=*/{{/*task=*/2, /*host=*/3}});
  const auto result = findBestMove(kSingleMovesQuery, /*hotContainer=*/1);
  REBALANCER_EXPECT_EQ_MOVESETS(
      {Move(object(1), container(1), container(3))}, result.getMoveSet());
}

CO_TEST_F(SqlMoveTypeTest, FindsNothingWithoutTime) {
  co_await createProblem();
  EXPECT_TRUE(
      findBestMove(kSingleMovesQuery, /*hotContainer=*/1, /*timeLimit=*/0)
          .isEmpty());
}

CO_TEST_F(SqlMoveTypeTest, RejectsInvalidQueries) {
  co_await createProblem();
  const auto expectInvalid = [&](std::string_view query,
                                 const std::string& message) {
    EXPECT_THAT(
        [&] { findBestMove(query, /*hotContainer=*/1); },
        testing::ThrowsMessage<std::invalid_argument>(
            testing::HasSubstr(message)))
        << query;
  };
  expectInvalid(
      "SELECT task, host FROM assignment WHERE host = :hot_container",
      "Unknown parameter :hot_container");
  expectInvalid("SELECT task FROM assignment", "2 to 4 columns");
  expectInvalid("SELECT task, host FROM servers", "no such table: servers");
}

class SqlMoveTypeContainerTypeTest : public MoveTestBase {
 protected:
  SqlMoveTypeContainerTypeTest() : MoveTestBase("task", "vm-host") {}
};

TEST_F(SqlMoveTypeContainerTypeTest, RejectsNamesThatCantNameTheParameter) {
  setInitialAssignment(
      entities::Map<std::string, std::vector<std::string>>{{"h1", {"t1"}}});
  const auto universe = buildUniverse();
  createProblem(
      /*objectiveTuple=*/{const_expr(0, *universe)},
      /*constraint=*/const_expr(0, *universe));
  interface::SqlMoveTypeSpec spec;
  spec.query() = "SELECT 't1', 'h1'";
  EXPECT_THAT(
      [&] {
        SqlMoveType(interface::LocalSearchSolverSpec(), spec, getProblem());
      },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("only letters, digits and underscores")));
}

} // namespace

} // namespace facebook::rebalancer::packer::tests
