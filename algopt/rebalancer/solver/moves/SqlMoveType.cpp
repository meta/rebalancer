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
#include "algopt/rebalancer/solver/sql/SqlDatabaseFactory.h"
#include "algopt/rebalancer/solver/utils/Problem.h"

#include <fmt/format.h>

#include <algorithm>
#include <cctype>
#include <stdexcept>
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
    const Problem& problem)
    : MoveType(solverConfigs),
      hotContainerParameter_(getHotContainerParameter(
          problem.getUniverse().getContainerTypeName())),
      getContainer_(
          [&assignment = problem.assignment](entities::ObjectId object) {
            return assignment.getContainer(object);
          }),
      database_(makeSqlDatabase(&problem.getUniverse(), getContainer_)),
      query_(prepareQuery(*database_, *spec.query(), hotContainerParameter_)) {
  // Checks the query's columns now, rather than in the first call.
  [[maybe_unused]] const MoveSetBatchReader checkColumns(
      query_, problem.getUniverse(), getContainer_);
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

  query_.setParameter(
      hotContainerParameter_, universe.getEntityName(hotContainer));
  MoveSetBatchReader reader(query_, universe, getContainer_);
  auto bestResult = MoveResult::makeEmpty();
  for (auto batch = reader.nextBatch(); !batch.empty();
       batch = reader.nextBatch()) {
    std::erase_if(batch, [&](const MoveSet& moveSet) {
      return !std::ranges::all_of(moveSet, isAllowed);
    });
    bestResult.aggregate(
        MoveHelper::findBest(
            problem.configs.threadPool.get(),
            batch,
            evaluate,
            timeLimit - timer.getSeconds(),
            parallelExecutionSelector(),
            name()));
    if (bestResult.isBetter(universe.getPrecision())) {
      break;
    }
    if (timer.getSeconds() >= timeLimit) {
      stats.incrNumTimeouts(bestResult);
      break;
    }
  }
  return bestResult;
}

} // namespace facebook::rebalancer
