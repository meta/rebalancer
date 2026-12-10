// (c) Meta Platforms, Inc. and affiliates. Confidential and proprietary.

#include "rebalancer/explorer/cpp_server/server/LocalSearchStages.h"

#include <fmt/core.h>
#include <folly/container/irange.h>
#include <thrift/lib/cpp/util/EnumUtils.h>

#include <algorithm>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>

namespace facebook::rebalancer::explorer {

namespace {

struct StageSpec {
  std::string label;
  int32_t tupleBegin = 0;
  int32_t tupleEnd = 0;
};

struct MoveSetRange {
  int32_t begin = 0;
  int32_t end = 0;
};

StageSpec makeStageSpec(
    std::string label,
    int32_t tupleBegin,
    int32_t tupleEnd,
    int32_t tupleCount) {
  return {
      .label = std::move(label),
      .tupleBegin = std::clamp(tupleBegin, 0, tupleCount),
      .tupleEnd = std::clamp(tupleEnd, 0, tupleCount)};
}

// The stages the solver spec declares, in solve order.
std::vector<StageSpec> getStageSpecs(
    const SolverT& solverSpec,
    int32_t tupleCount) {
  std::vector<StageSpec> specs;
  switch (solverSpec.getType()) {
    case SolverT::Type::localSearchStageSolverSpec:
      for (const auto& stage :
           *solverSpec.localSearchStageSolverSpec()->stageSpecs()) {
        specs.push_back(makeStageSpec(
            stage.name().value_or(""),
            *stage.begin(),
            *stage.end(),
            tupleCount));
      }
      return specs;
    case SolverT::Type::rasHybridSolverSpec:
#ifndef REBALANCER_OSS_BUILD
      // RasHybridSolver runs one stage per goal index.
      for (const auto& stage :
           *solverSpec.rasHybridSolverSpec()->localSearchStages()) {
        specs.push_back(makeStageSpec(
            *stage.name(), *stage.goalIdx(), *stage.goalIdx() + 1, tupleCount));
      }
#endif
      return specs;
    case SolverT::Type::localSearchSolverSpec:
      specs.push_back(makeStageSpec("", 0, tupleCount, tupleCount));
      return specs;
    case SolverT::Type::optimalSolverSpec:
    case SolverT::Type::optimalSubsetSolverSpec:
    case SolverT::Type::__EMPTY__:
      return specs;
  }
  throw std::runtime_error(
      fmt::format(
          "Unknown solver type: {}", static_cast<int>(solverSpec.getType())));
}

// A local search without stages, summarized as one stage.
interface::StageSummary summarizeSolve(
    const interface::SolverReport& report,
    const interface::AssignmentSolution& solution) {
  interface::StageSummary stage;
  stage.endReason() = *report.endReason();
  stage.moveStats().copy_from(report.moveStats());
  stage.evalStats().copy_from(report.evalStats());
  stage.duration() = report.moveStats().has_value()
      ? *report.moveStats()->durationSecs()
      : *solution.problemProfile()->solveSec();
  if (const auto& summary = solution.finalEvaluationSummary();
      summary.has_value()) {
    stage.finalEvaluationSummary() = *summary;
  }
  return stage;
}

// The stage summaries of the last report that has any.
std::vector<interface::StageSummary> getRecordedStageSummaries(
    const interface::AssignmentSolution& solution) {
  const auto& reports = *solution.solverSummaries();
  for (auto it = reports.rbegin(); it != reports.rend(); ++it) {
    if (const auto& stages = it->stagesSummaries();
        stages.has_value() && !stages->empty()) {
      return *stages;
    }
  }
  return {};
}

// Each stage's move sets, or nullopt when a move set has no stage id or the
// stage ids do not run from 0 to stageCount - 1 in order.
std::optional<std::vector<MoveSetRange>> getStageMoveSetRanges(
    const std::vector<interface::MovesSummary>& moveSets,
    size_t stageCount) {
  std::vector<MoveSetRange> ranges(stageCount);
  int32_t lastStageId = 0;
  for (const auto i : folly::irange(moveSets.size())) {
    const auto& stageId = moveSets[i].stageId();
    if (!stageId.has_value() || *stageId < lastStageId ||
        *stageId >= static_cast<int32_t>(stageCount)) {
      return std::nullopt;
    }
    lastStageId = *stageId;
    ranges[*stageId].end = static_cast<int32_t>(i) + 1;
  }
  // Stages run one after another, so each starts where the one before it
  // ends; a stage without move sets also ends there.
  int32_t previousEnd = 0;
  for (auto& range : ranges) {
    range.end = std::max(range.end, previousEnd);
    range.begin = previousEnd;
    previousEnd = range.end;
  }
  return ranges;
}

std::optional<std::vector<MoveSetRange>> getMoveSetRanges(
    const interface::AssignmentSolution& solution,
    size_t stageCount,
    bool isWholeSolve) {
  const auto& moveSets = solution.movesSummary();
  if (!moveSets.has_value()) {
    return std::nullopt;
  }
  if (isWholeSolve) {
    return std::vector<MoveSetRange>{
        {.begin = 0, .end = static_cast<int32_t>(moveSets->size())}};
  }
  return getStageMoveSetRanges(*moveSets, stageCount);
}

// Keeps the global stats of the final evaluation summary; the per-container
// and per-object maps can hold an entry for every container and object.
void trimFinalEvaluationSummary(interface::StageSummary& stage) {
  auto& summary = *stage.finalEvaluationSummary();
  summary.sourceContainerStats()->clear();
  summary.destinationContainerStats()->clear();
  summary.objectStats()->clear();
}

} // namespace

std::vector<LocalSearchStage> buildLocalSearchStages(
    const interface::AssignmentSolution& solution,
    const SolverT& solverSpec,
    int32_t tupleCount) {
  auto summaries = getRecordedStageSummaries(solution);
  const bool isWholeSolve = summaries.empty();
  if (isWholeSolve) {
    if (solverSpec.getType() != SolverT::Type::localSearchSolverSpec ||
        solution.solverSummaries()->empty()) {
      return {};
    }
    summaries.push_back(
        summarizeSolve(solution.solverSummaries()->back(), solution));
  }

  const auto specs = getStageSpecs(solverSpec, tupleCount);
  const auto ranges =
      getMoveSetRanges(solution, summaries.size(), isWholeSolve);

  std::vector<LocalSearchStage> stages;
  stages.reserve(summaries.size());
  for (const auto i : folly::irange(summaries.size())) {
    LocalSearchStage stage;
    stage.stageId() = static_cast<int32_t>(i);
    if (specs.size() == summaries.size()) {
      stage.label() = specs[i].label;
      stage.tupleBegin() = specs[i].tupleBegin;
      stage.tupleEnd() = specs[i].tupleEnd;
    }
    if (ranges.has_value()) {
      stage.moveSetBegin() = (*ranges)[i].begin;
      stage.moveSetEnd() = (*ranges)[i].end;
    }
    stage.endReason() =
        apache::thrift::util::enumNameSafe(*summaries[i].endReason());
    trimFinalEvaluationSummary(summaries[i]);
    stage.summary() = std::move(summaries[i]);
    stages.push_back(std::move(stage));
  }
  return stages;
}

std::vector<int32_t>
sampleSteps(int32_t firstStep, int32_t lastStep, int32_t maxPoints) {
  if (firstStep > lastStep) {
    throw std::runtime_error(
        fmt::format(
            "First step {} is after last step {}", firstStep, lastStep));
  }
  if (maxPoints < 2) {
    throw std::runtime_error(
        fmt::format("maxPoints must be at least 2, got {}", maxPoints));
  }
  const int64_t count = static_cast<int64_t>(lastStep) - firstStep + 1;
  std::vector<int32_t> steps;
  if (count <= maxPoints) {
    steps.reserve(count);
    for (const auto step : folly::irange(firstStep, lastStep + 1)) {
      steps.push_back(step);
    }
    return steps;
  }
  // count > maxPoints, so consecutive samples are more than one step apart
  // and rounding never repeats a step.
  steps.reserve(maxPoints);
  const int64_t span = count - 1;
  const int64_t intervals = maxPoints - 1;
  for (const auto i : folly::irange<int64_t>(maxPoints)) {
    steps.push_back(
        firstStep +
        static_cast<int32_t>((i * span + intervals / 2) / intervals));
  }
  return steps;
}

} // namespace facebook::rebalancer::explorer
