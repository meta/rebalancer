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

#include "algopt/rebalancer/solver/moves/SqlMoveType.h"

#include "algopt/rebalancer/algopt_common/Timer.h"
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/moves/InvalidMoveFilter.h"
#include "algopt/rebalancer/solver/moves/Move.h"
#include "algopt/rebalancer/solver/moves/MoveHelper.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/moves/MovesEvaluator.h"
#include "algopt/rebalancer/solver/sql/MoveSetBatchReader.h"
#include "algopt/rebalancer/solver/utils/LocalSearchObjective.h"
#include "algopt/rebalancer/solver/utils/Problem.h"

#include <fmt/format.h>
#include <folly/container/F14Set.h>

#include <algorithm>
#include <cctype>
#include <stdexcept>
#include <utility>
#include <vector>

namespace facebook::rebalancer {

namespace {

// The parameter that holds the hot container's name, such as ":hot_host".
std::string getHotContainerParameter(std::string_view containerTypeName) {
  if (containerTypeName.empty() ||
      !std::ranges::all_of(containerTypeName, [](unsigned char c) {
        return std::isalnum(c) != 0 || c == '_';
      })) {
    throw std::invalid_argument(
        fmt::format(
            "SQL move types name their parameter after the container type, so "
            "it must hold only letters, digits and underscores: '{}'",
            containerTypeName));
  }
  return fmt::format(":hot_{}", containerTypeName);
}

SqlQuery prepareQuery(
    SqlDatabase& database,
    std::string_view sql,
    const std::string& hotContainerParameter) {
  auto query = database.prepare(sql);
  for (const auto& parameter : query.getParameters()) {
    if (parameter != hotContainerParameter) {
      throw std::invalid_argument(
          fmt::format(
              "Unknown parameter {} in an SQL move type query: the only "
              "parameter is {}",
              parameter,
              hotContainerParameter));
    }
  }
  return query;
}

} // namespace

SqlMoveType::SqlMoveType(
    const interface::LocalSearchSolverSpec& solverConfigs,
    const interface::SqlMoveTypeSpec& spec,
    Problem& problem)
    : MoveType(solverConfigs),
      hotContainerParameter_(getHotContainerParameter(
          problem.getUniverse().getContainerTypeName())),
      getContainer_(
          [&assignment = problem.assignment](entities::ObjectId object) {
            return assignment.getContainer(object);
          }),
      query_(prepareQuery(
          problem.getSqlDatabase(),
          *spec.query(),
          hotContainerParameter_)),
      maxImprovingBatches_(*spec.maxImprovingBatches()) {
  if (maxImprovingBatches_ < 1) {
    throw std::invalid_argument(
        fmt::format(
            "An SQL move type needs maxImprovingBatches of at least 1: {}",
            maxImprovingBatches_));
  }
  // Checks the query's columns now, rather than in the first call.
  [[maybe_unused]] const MoveSetBatchReader checkColumns(
      query_, problem.getUniverse(), getContainer_);
  problem.getSqlDatabase().buildIndexes();
}

std::string SqlMoveType::name() const {
  return std::string(kSqlMoveTypeName);
}

MoveResult SqlMoveType::findBestMove(
    const MovesEvaluator& evaluator,
    entities::ContainerId hotContainer,
    MoveStatsAggregator& stats,
    const SearchHints& /*hints*/,
    double timeLimit) {
  const algopt::Timer timer(true);
  const auto& problem = evaluator.getProblem();
  const auto& universe = problem.getUniverse();
  const auto* const filter = problem.getInvalidMoveFilter();
  const auto isAllowed = [&](const Move& move) {
    return !problem.fixed_objects.contains(move.getObject()) &&
        !problem.not_accepting_containers.contains(
            move.getDestinationContainer()) &&
        !isMoveInvalid(
            filter, move.getObject(), move.getDestinationContainer(), stats);
  };
  const std::function<MoveResult(const MoveSet&)> evaluate =
      [&](const MoveSet& moveSet) {
        auto result = evaluator.evaluate(MoveSet(moveSet));
        stats.add(result);
        return result;
      };
  // The improving move sets kept so far, from earlier batches, and the objects
  // they move.
  MoveSet accumulated;
  folly::F14FastSet<entities::ObjectId> movedObjects;

  query_.setParameter(
      hotContainerParameter_, universe.getEntityName(hotContainer));
  MoveSetBatchReader reader(query_, universe, getContainer_);
  // Without an improving batch, the best move set of all batches.
  auto bestResult = MoveResult::makeEmpty();
  // The result of `accumulated`.
  auto accumulatedResult = MoveResult::makeEmpty();
  int improvingBatches = 0;
  for (auto batch = reader.nextBatch(); !batch.empty();
       batch = reader.nextBatch()) {
    std::erase_if(batch, [&](const MoveSet& moveSet) {
      return !std::ranges::all_of(moveSet, isAllowed) ||
          std::ranges::any_of(moveSet, [&](const Move& move) {
            return movedObjects.contains(move.getObject());
          });
    });
    auto result = MoveHelper::findBest(
        problem.configs.threadPool.get(),
        batch,
        evaluate,
        timeLimit - timer.getSeconds(),
        parallelExecutionSelector(),
        name());
    // Past the first improving batch, the batch's best move set, evaluated
    // alone, is kept only if it also improves on the accumulated ones when
    // evaluated with them.
    if (improvingBatches > 0 && result.isBetter(universe.getPrecision())) {
      auto moves = accumulated;
      for (const auto& move : result.getMoveSet()) {
        moves.insert(move);
      }
      result = evaluate(moves);
    }
    const auto improves = improvingBatches == 0
        ? result.isBetter(universe.getPrecision())
        : result.isValid() &&
            LocalSearchObjectiveValue::isStrictlyBetter(
                result.getValue(),
                accumulatedResult.getValue(),
                universe.getPrecision());
    if (improves) {
      accumulated = result.getMoveSet();
      for (const auto& move : accumulated) {
        movedObjects.insert(move.getObject());
      }
      accumulatedResult = std::move(result);
      ++improvingBatches;
    } else if (improvingBatches == 0) {
      bestResult.aggregate(std::move(result));
    }
    if (improvingBatches >= maxImprovingBatches_) {
      break;
    }
    if (timer.getSeconds() >= timeLimit) {
      stats.incrNumTimeouts(
          improvingBatches > 0 ? accumulatedResult : bestResult);
      break;
    }
  }
  return improvingBatches > 0 ? std::move(accumulatedResult)
                              : std::move(bestResult);
}

} // namespace facebook::rebalancer
