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
#include "algopt/rebalancer/solver/sql/MoveSetBatchReader.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"
#include "algopt/rebalancer/solver/sql/SqlDatabaseFactory.h"
#include "algopt/rebalancer/solver/utils/Assignment.h"

#include <fmt/format.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <functional>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace facebook::rebalancer::tests {

namespace {

using Members = entities::Map<std::string, std::vector<std::string>>;
// The moves of a move set, such as "t1: h1 -> h2", in the order of their rows.
using Moves = std::vector<std::string>;
using Batch = std::vector<Moves>;
using Batches = std::vector<Batch>;

// t1 and t2 are on h1, t3 on h2 and t4 on h3; h4 is empty.
class MoveSetBatchReaderTest
    : public testing::Test,
      public entities::tests::UniverseBuilderTestUtils {
 protected:
  MoveSetBatchReaderTest() : UniverseBuilderTestUtils("task", "host") {
    setInitialAssignment(
        Members{
            {"h1", {"t1", "t2"}}, {"h2", {"t3"}}, {"h3", {"t4"}}, {"h4", {}}});
    buildUniverse();
    assignment_ =
        Assignment(getUniverse().getContainers().getInitialAssignment());
    database_ = makeSqlDatabase(&getUniverse(), getContainer_);
  }

  Batch describe(const std::vector<MoveSet>& moveSets) const {
    const auto& universe = getUniverse();
    Batch batch;
    for (const auto& moveSet : moveSets) {
      auto& moves = batch.emplace_back();
      for (const auto& move : moveSet) {
        moves.push_back(
            fmt::format(
                "{}: {} -> {}",
                universe.getEntityName(move.getObject()),
                universe.getEntityName(move.getSourceContainer()),
                universe.getEntityName(move.getDestinationContainer())));
      }
    }
    return batch;
  }

  // Reads every batch of a run of `query`.
  Batches readBatches(SqlQuery& query) const {
    MoveSetBatchReader reader(query, getUniverse(), getContainer_);
    Batches batches;
    for (auto batch = reader.nextBatch(); !batch.empty();
         batch = reader.nextBatch()) {
      batches.push_back(describe(batch));
    }
    return batches;
  }

  Batches readBatches(std::string_view sql) const {
    auto query = database_->prepare(sql);
    return readBatches(query);
  }

  void expectInvalid(std::string_view sql, const std::string& message) const {
    EXPECT_THAT(
        [&] { readBatches(sql); },
        testing::ThrowsMessage<std::invalid_argument>(
            testing::HasSubstr(message)))
        << sql;
  }

  Assignment assignment_;
  std::function<entities::ContainerId(entities::ObjectId)> getContainer_ =
      [this](entities::ObjectId object) {
        return assignment_.getContainer(object);
      };
  // After assignment_ and getContainer_, which its tables read.
  std::unique_ptr<SqlDatabase> database_;
};

TEST_F(MoveSetBatchReaderTest, ReadsSingleMoves) {
  EXPECT_EQ(
      readBatches(
          "SELECT task, 'h4' FROM assignment WHERE host = 'h1' ORDER BY task"),
      (Batches{{{"t1: h1 -> h4"}, {"t2: h1 -> h4"}}}));
}

TEST_F(MoveSetBatchReaderTest, ReadsMoveSets) {
  EXPECT_EQ(
      readBatches(
          "SELECT * FROM (VALUES "
          "('t1', 'h2', 'swap'), ('t3', 'h1', 'swap'), ('t2', 'h3', 'move'))"),
      (Batches{{{"t1: h1 -> h2", "t3: h2 -> h1"}, {"t2: h1 -> h3"}}}));
}

TEST_F(MoveSetBatchReaderTest, ReadsNumbersAsMoveSets) {
  EXPECT_EQ(
      readBatches(
          "SELECT * FROM (VALUES ('t1', 'h2', 1), ('t3', 'h1', 1), "
          "('t2', 'h4', 2.5), ('t4', 'h4', 2.5))"),
      (Batches{
          {{"t1: h1 -> h2", "t3: h2 -> h1"}, {"t2: h1 -> h4", "t4: h3 -> h4"}},
      }));
}

TEST_F(MoveSetBatchReaderTest, ReadsRowsWithoutAMoveSetAsSingleMoves) {
  EXPECT_EQ(
      readBatches(
          "SELECT * FROM (VALUES ('t1', 'h2', NULL), ('t2', 'h2', NULL))"),
      (Batches{{{"t1: h1 -> h2"}, {"t2: h1 -> h2"}}}));
}

TEST_F(MoveSetBatchReaderTest, ReadsNoBatchesFromNoRows) {
  EXPECT_TRUE(readBatches("SELECT task, host FROM assignment WHERE host = 'h4'")
                  .empty());
}

TEST_F(MoveSetBatchReaderTest, ReadsBatches) {
  EXPECT_EQ(
      readBatches(
          "SELECT * FROM (VALUES ('t1', 'h2', NULL, 1), ('t2', 'h3', NULL, 1), "
          "('t1', 'h4', 's', 2.5), ('t3', 'h4', 's', 2.5), "
          "('t4', 'h4', NULL, 'last'))"),
      (Batches{
          {{"t1: h1 -> h2"}, {"t2: h1 -> h3"}},
          {{"t1: h1 -> h4", "t3: h2 -> h4"}},
          {{"t4: h3 -> h4"}},
      }));
}

TEST_F(MoveSetBatchReaderTest, ReadsNullAsABatch) {
  EXPECT_EQ(
      readBatches(
          "SELECT * FROM (VALUES ('t1', 'h2', NULL, NULL), "
          "('t2', 'h3', NULL, NULL), ('t3', 'h4', NULL, 1))"),
      (Batches{{{"t1: h1 -> h2"}, {"t2: h1 -> h3"}}, {{"t3: h2 -> h4"}}}));
}

TEST_F(MoveSetBatchReaderTest, StartsANewMoveSetWithEachBatch) {
  EXPECT_EQ(
      readBatches(
          "SELECT * FROM (VALUES ('t1', 'h2', 's', 1), ('t3', 'h1', 's', 1), "
          "('t2', 'h3', 's', 2), ('t4', 'h4', 's', 2))"),
      (Batches{
          {{"t1: h1 -> h2", "t3: h2 -> h1"}},
          {{"t2: h1 -> h3", "t4: h3 -> h4"}},
      }));
}

TEST_F(MoveSetBatchReaderTest, AllowsMoveSetsOfDifferentBatchesToShareValues) {
  EXPECT_EQ(
      readBatches(
          "SELECT * FROM (VALUES ('t1', 'h2', 'a', 1), ('t3', 'h1', 'a', 1), "
          "('t2', 'h3', 'b', 1), ('t2', 'h4', 'a', 2), ('t4', 'h1', 'a', 2))"),
      (Batches{
          {{"t1: h1 -> h2", "t3: h2 -> h1"}, {"t2: h1 -> h3"}},
          {{"t2: h1 -> h4", "t4: h3 -> h1"}},
      }));
}

TEST_F(MoveSetBatchReaderTest, ReadsOneBatchAtATime) {
  auto query = database_->prepare(
      "SELECT * FROM (VALUES ('t1', 'h2', NULL, 1), ('t2', 'h3', NULL, 2), "
      "('t9', 'h2', NULL, 2))");
  MoveSetBatchReader reader(query, getUniverse(), getContainer_);
  EXPECT_EQ(describe(reader.nextBatch()), (Batch{{"t1: h1 -> h2"}}));
  EXPECT_THAT(
      [&] { reader.nextBatch(); },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("unknown task: t9")));
}

TEST_F(MoveSetBatchReaderTest, ReadsTheFirstRowOfTheNextBatch) {
  auto query = database_->prepare(
      "SELECT * FROM (VALUES ('t1', 'h2', NULL, 1), ('t9', 'h2', NULL, 2))");
  MoveSetBatchReader reader(query, getUniverse(), getContainer_);
  EXPECT_THAT(
      [&] { reader.nextBatch(); },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("unknown task: t9")));
}

// Swaps each task on the hot host with each task on another host, one host at
// a time.
constexpr std::string_view kSwapsQuery =
    "WITH pairs AS ("
    "  SELECT a.task AS a_task, a.host AS a_host, b.task AS b_task, "
    "    b.host AS b_host "
    "  FROM assignment a JOIN assignment b ON b.host != a.host "
    "  WHERE a.host = :hot_host) "
    "SELECT a_task, b_host, a_task || ' ' || b_task AS swap, b_host AS batch "
    "FROM pairs "
    "UNION ALL "
    "SELECT b_task, a_host, a_task || ' ' || b_task, b_host FROM pairs "
    "ORDER BY batch, swap, 1";

TEST_F(MoveSetBatchReaderTest, ReadsTheBatchesOfEachHotContainer) {
  auto query = database_->prepare(kSwapsQuery);
  query.setParameter(":hot_host", "h2");
  EXPECT_EQ(
      readBatches(query),
      (Batches{
          {{"t1: h1 -> h2", "t3: h2 -> h1"}, {"t2: h1 -> h2", "t3: h2 -> h1"}},
          {{"t3: h2 -> h3", "t4: h3 -> h2"}},
      }));
  query.setParameter(":hot_host", "h3");
  EXPECT_EQ(
      readBatches(query),
      (Batches{
          {{"t1: h1 -> h3", "t4: h3 -> h1"}, {"t2: h1 -> h3", "t4: h3 -> h1"}},
          {{"t3: h2 -> h3", "t4: h3 -> h2"}},
      }));
}

TEST_F(MoveSetBatchReaderTest, ReadsFromTheFirstRow) {
  auto query = database_->prepare(
      "SELECT task, 'h4' FROM assignment WHERE host = 'h1' ORDER BY task");
  ASSERT_TRUE(query.nextRow([](std::span<const SqlValue>) {}));
  EXPECT_EQ(
      readBatches(query), (Batches{{{"t1: h1 -> h4"}, {"t2: h1 -> h4"}}}));
}

TEST_F(MoveSetBatchReaderTest, FollowsTheLiveAssignment) {
  assignment_.moveTo(object("t1"), container("h3"));
  EXPECT_EQ(
      readBatches(
          "SELECT task, 'h4' FROM assignment WHERE host = 'h3' ORDER BY task"),
      (Batches{{{"t1: h3 -> h4"}, {"t4: h3 -> h4"}}}));
}

TEST_F(MoveSetBatchReaderTest, RejectsQueriesWithoutTwoToFourColumns) {
  expectInvalid(
      "SELECT task FROM assignment WHERE host = 'h4'",
      "returns 2 to 4 columns (the object, its destination and, optionally, a "
      "move set and a batch), not 1");
  expectInvalid("SELECT 't1', 'h2', 's', 1, 'x'", "not 5");
}

TEST_F(MoveSetBatchReaderTest, RejectsUnknownNames) {
  expectInvalid("SELECT 't9', 'h2'", "unknown task: t9");
  expectInvalid("SELECT 't1', 'h9'", "unknown host: h9");
  expectInvalid("SELECT NULL, 'h2'", "first column");
  expectInvalid("SELECT 't1', 2", "second column");
}

TEST_F(MoveSetBatchReaderTest, RejectsMovesIntoTheCurrentContainer) {
  expectInvalid(
      "SELECT 't1', 'h1'", "moves t1 into h1, which already holds it");
}

TEST_F(MoveSetBatchReaderTest, RejectsObjectsMovedTwiceInAMoveSet) {
  expectInvalid(
      "SELECT * FROM (VALUES ('t1', 'h2', 's'), ('t1', 'h3', 's'))",
      "moves t1 twice in one move set");
}

TEST_F(MoveSetBatchReaderTest, RejectsMoveSetsWhoseRowsArentContiguous) {
  expectInvalid(
      "SELECT * FROM (VALUES "
      "('t1', 'h2', 's1'), ('t2', 'h3', 's2'), ('t3', 'h1', 's1'))",
      "rows of move set s1 aren't contiguous");
  expectInvalid(
      "SELECT * FROM (VALUES "
      "('t1', 'h2', 's1'), ('t2', 'h3', NULL), ('t3', 'h1', 's1'))",
      "rows of move set s1 aren't contiguous");
  expectInvalid(
      "SELECT * FROM (VALUES "
      "('t1', 'h2', 1), ('t2', 'h3', 2), ('t3', 'h1', 1))",
      "rows of move set 1 aren't contiguous");
}

TEST_F(MoveSetBatchReaderTest, RejectsBatchesWhoseRowsArentContiguous) {
  expectInvalid(
      "SELECT * FROM (VALUES "
      "('t1', 'h2', NULL, 1), ('t2', 'h3', NULL, 2), ('t3', 'h1', NULL, 1))",
      "rows of batch 1 aren't contiguous");
  expectInvalid(
      "SELECT * FROM (VALUES ('t1', 'h2', NULL, NULL), "
      "('t2', 'h3', NULL, 1), ('t3', 'h1', NULL, NULL))",
      "rows of batch NULL aren't contiguous");
}

} // namespace

} // namespace facebook::rebalancer::tests
