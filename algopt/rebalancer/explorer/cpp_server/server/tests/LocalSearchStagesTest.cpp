// (c) Meta Platforms, Inc. and affiliates. Confidential and proprietary.

#include "algopt/rebalancer/algopt_common/TestUtils.h"
#include "rebalancer/explorer/cpp_server/server/LocalSearchStages.h"

#include <gtest/gtest.h>

#include <optional>
#include <string>
#include <vector>

using namespace facebook::rebalancer;
using namespace facebook::rebalancer::explorer;
using namespace facebook::rebalancer::interface;

namespace {

StageSummary
makeStageSummary(std::string name, EndReason endReason, int32_t numMoves) {
  StageSummary stage;
  stage.name() = std::move(name);
  stage.duration() = 1.5;
  stage.endReason() = endReason;
  stage.moveStats().emplace();
  stage.moveStats()->numMoves() = numMoves;
  stage.moveStats()->moveTypes() = {"SINGLE_FAST"};
  stage.finalEvaluationSummary()->globalStats()->totalCount() = 7;
  (*stage.finalEvaluationSummary()->objectStats())["task0"].totalCount() = 7;
  return stage;
}

StageSummary trimmed(StageSummary stage) {
  stage.finalEvaluationSummary()->objectStats()->clear();
  return stage;
}

MovesSummary makeMoveSet(std::optional<int32_t> stageId) {
  MovesSummary moveSet;
  moveSet.moves()->emplace_back();
  moveSet.stageId().from_optional(stageId);
  return moveSet;
}

LocalSearchStageSpec
makeStageSpec(std::optional<std::string> name, int32_t begin, int32_t end) {
  LocalSearchStageSpec spec;
  spec.name().from_optional(std::move(name));
  spec.begin() = begin;
  spec.end() = end;
  return spec;
}

SolverT makeStageSolverSpec(std::vector<LocalSearchStageSpec> stageSpecs) {
  SolverT solverSpec;
  solverSpec.localSearchStageSolverSpec().emplace();
  solverSpec.localSearchStageSolverSpec()->stageSpecs() = std::move(stageSpecs);
  return solverSpec;
}

AssignmentSolution makeStageSolution(
    std::vector<StageSummary> stageSummaries,
    std::vector<MovesSummary> moveSets) {
  AssignmentSolution solution;
  SolverReport report;
  report.stagesSummaries() = std::move(stageSummaries);
  solution.solverSummaries()->push_back(std::move(report));
  solution.movesSummary() = std::move(moveSets);
  return solution;
}

LocalSearchStage makeExpectedStage(
    int32_t stageId,
    std::string label,
    std::optional<std::pair<int32_t, int32_t>> tupleRange,
    std::optional<std::pair<int32_t, int32_t>> moveSetRange,
    StageSummary summary,
    std::string endReason) {
  LocalSearchStage stage;
  stage.stageId() = stageId;
  stage.label() = std::move(label);
  if (tupleRange) {
    stage.tupleBegin() = tupleRange->first;
    stage.tupleEnd() = tupleRange->second;
  }
  if (moveSetRange) {
    stage.moveSetBegin() = moveSetRange->first;
    stage.moveSetEnd() = moveSetRange->second;
  }
  stage.summary() = std::move(summary);
  stage.endReason() = std::move(endReason);
  return stage;
}

} // namespace

TEST(LocalSearchStagesTest, StageSolverStagesFollowTheSpecAndMoveSets) {
  const std::vector<StageSummary> summaries = {
      makeStageSummary("Stage-0: a", EndReason::UNABLE_TO_FIND_MORE_MOVES, 2),
      makeStageSummary("Stage-1", EndReason::OPTIMAL, 0),
      makeStageSummary("Stage-2: c", EndReason::HIT_TIME_LIMIT, 1)};
  const auto solution = makeStageSolution(
      summaries, {makeMoveSet(0), makeMoveSet(0), makeMoveSet(2)});
  const auto solverSpec = makeStageSolverSpec(
      {makeStageSpec("a", 0, 1),
       makeStageSpec(std::nullopt, 1, 2),
       makeStageSpec("c", 2, 100)});

  const std::vector<LocalSearchStage> expected = {
      makeExpectedStage(
          0,
          "a",
          {{0, 1}},
          {{0, 2}},
          trimmed(summaries[0]),
          "UNABLE_TO_FIND_MORE_MOVES"),
      makeExpectedStage(
          1, "", {{1, 2}}, {{2, 2}}, trimmed(summaries[1]), "OPTIMAL"),
      makeExpectedStage(
          2, "c", {{2, 3}}, {{2, 3}}, trimmed(summaries[2]), "HIT_TIME_LIMIT"),
  };
  EXPECT_EQ(
      expected, buildLocalSearchStages(solution, solverSpec, /*tupleCount=*/3));
}

TEST(LocalSearchStagesTest, LocalSearchWithoutStagesIsOneStage) {
  AssignmentSolution solution;
  SolverReport report;
  report.endReason() = EndReason::UNABLE_TO_FIND_MORE_MOVES;
  report.moveStats().emplace();
  report.moveStats()->durationSecs() = 2.5;
  report.moveStats()->numMoves() = 3;
  report.evalStats().emplace();
  report.evalStats()->numEvals() = 40;
  solution.solverSummaries()->push_back(report);
  solution.movesSummary() = {
      makeMoveSet(std::nullopt),
      makeMoveSet(std::nullopt),
      makeMoveSet(std::nullopt)};
  FinalEvaluationSummary finalEvaluationSummary;
  finalEvaluationSummary.globalStats()->totalCount() = 9;
  (*finalEvaluationSummary.objectStats())["task0"].totalCount() = 9;
  solution.finalEvaluationSummary() = finalEvaluationSummary;
  SolverT solverSpec;
  solverSpec.localSearchSolverSpec().emplace();

  StageSummary summary;
  summary.endReason() = EndReason::UNABLE_TO_FIND_MORE_MOVES;
  summary.duration() = 2.5;
  summary.moveStats() = *report.moveStats();
  summary.evalStats() = *report.evalStats();
  summary.finalEvaluationSummary()->globalStats()->totalCount() = 9;
  const std::vector<LocalSearchStage> expected = {makeExpectedStage(
      0, "", {{0, 4}}, {{0, 3}}, summary, "UNABLE_TO_FIND_MORE_MOVES")};
  EXPECT_EQ(
      expected, buildLocalSearchStages(solution, solverSpec, /*tupleCount=*/4));
}

TEST(LocalSearchStagesTest, OptimalSolverHasNoStages) {
  AssignmentSolution solution;
  solution.solverSummaries()->emplace_back();
  SolverT solverSpec;
  solverSpec.optimalSolverSpec().emplace();

  EXPECT_TRUE(
      buildLocalSearchStages(solution, solverSpec, /*tupleCount=*/2).empty());
}

TEST(LocalSearchStagesTest, MoveSetsWithoutStageIdsLeaveRangesUnset) {
  const std::vector<StageSummary> summaries = {
      makeStageSummary("Stage-0", EndReason::OPTIMAL, 1),
      makeStageSummary("Stage-1", EndReason::OPTIMAL, 1)};
  const auto solution =
      makeStageSolution(summaries, {makeMoveSet(0), makeMoveSet(std::nullopt)});
  const auto solverSpec = makeStageSolverSpec(
      {makeStageSpec(std::nullopt, 0, 1), makeStageSpec(std::nullopt, 1, 2)});

  const std::vector<LocalSearchStage> expected = {
      makeExpectedStage(
          0, "", {{0, 1}}, std::nullopt, trimmed(summaries[0]), "OPTIMAL"),
      makeExpectedStage(
          1, "", {{1, 2}}, std::nullopt, trimmed(summaries[1]), "OPTIMAL"),
  };
  EXPECT_EQ(
      expected, buildLocalSearchStages(solution, solverSpec, /*tupleCount=*/2));
}

TEST(LocalSearchStagesTest, SpecWithOtherStageCountLeavesTuplesUnset) {
  const std::vector<StageSummary> summaries = {
      makeStageSummary("Stage-0", EndReason::OPTIMAL, 1)};
  const auto solution = makeStageSolution(summaries, {makeMoveSet(0)});
  const auto solverSpec =
      makeStageSolverSpec({makeStageSpec("a", 0, 1), makeStageSpec("b", 1, 2)});

  const std::vector<LocalSearchStage> expected = {makeExpectedStage(
      0, "", std::nullopt, {{0, 1}}, trimmed(summaries[0]), "OPTIMAL")};
  EXPECT_EQ(
      expected, buildLocalSearchStages(solution, solverSpec, /*tupleCount=*/2));
}

#ifndef REBALANCER_OSS_BUILD
TEST(LocalSearchStagesTest, RasHybridStagesImproveOneGoalIndexEach) {
  const std::vector<StageSummary> summaries = {
      makeStageSummary("Stage-0: SURPLUS", EndReason::OPTIMAL, 1),
      makeStageSummary("Stage-1: SPREAD", EndReason::OPTIMAL, 0)};
  const auto solution = makeStageSolution(summaries, {makeMoveSet(0)});
  SolverT solverSpec;
  auto& rasStages =
      *solverSpec.rasHybridSolverSpec().emplace().localSearchStages();
  rasStages.emplace_back();
  rasStages.back().name() = "SURPLUS";
  rasStages.back().goalIdx() = 0;
  rasStages.emplace_back();
  rasStages.back().name() = "SPREAD";
  rasStages.back().goalIdx() = 2;

  const std::vector<LocalSearchStage> expected = {
      makeExpectedStage(
          0, "SURPLUS", {{0, 1}}, {{0, 1}}, trimmed(summaries[0]), "OPTIMAL"),
      makeExpectedStage(
          1, "SPREAD", {{2, 3}}, {{1, 1}}, trimmed(summaries[1]), "OPTIMAL"),
  };
  EXPECT_EQ(
      expected, buildLocalSearchStages(solution, solverSpec, /*tupleCount=*/3));
}
#endif

TEST(LocalSearchStagesTest, SampleStepsKeepsEveryStepWhenFew) {
  EXPECT_EQ((std::vector<int32_t>{3, 4, 5, 6}), sampleSteps(3, 6, 10));
  EXPECT_EQ((std::vector<int32_t>{2}), sampleSteps(2, 2, 10));
}

TEST(LocalSearchStagesTest, SampleStepsSpacesStepsEvenlyAndKeepsEnds) {
  EXPECT_EQ((std::vector<int32_t>{0, 50, 100}), sampleSteps(0, 100, 3));
  EXPECT_EQ((std::vector<int32_t>{10, 13, 17, 20}), sampleSteps(10, 20, 4));
}

TEST(LocalSearchStagesTest, SampleStepsRejectsBadArguments) {
  REBALANCER_EXPECT_RUNTIME_ERROR(
      sampleSteps(5, 4, 10), "First step 5 is after last step 4");
  REBALANCER_EXPECT_RUNTIME_ERROR(
      sampleSteps(0, 4, 1), "maxPoints must be at least 2, got 1");
}
