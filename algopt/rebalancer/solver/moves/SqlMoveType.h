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

#pragma once

#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/interface/thrift/gen-cpp2/SolverSpecs_types.h"
#include "algopt/rebalancer/solver/moves/MoveResult.h"
#include "algopt/rebalancer/solver/moves/MoveType.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <functional>
#include <string>
#include <string_view>

namespace facebook::rebalancer {

class Problem;

constexpr inline std::string_view kSqlMoveTypeName = "SQL";

/**
 * A move type whose move sets an SQL query picks (see SqlMoveTypeSpec). Each
 * call runs the query for the hot container, and reads its move sets one batch
 * at a time (see MoveSetBatchReader). It drops the move sets that the problem
 * doesn't allow, such as moves of fixed objects, and evaluates the rest of the
 * batch in parallel. It returns as soon as a batch holds an improving move set,
 * without reading the next batches, and otherwise returns the best move set of
 * all batches. With SqlMoveTypeSpec.maxImprovingBatches, it reads on and
 * returns the improving move sets of up to that many batches as one.
 */
class SqlMoveType : public MoveType {
 public:
  // Prepares the spec's query on `problem.getSqlDatabase()`, and builds the
  // indexes it requests. Throws std::invalid_argument if the query is invalid,
  // uses a parameter other than `:hot_<container type>`, or doesn't return 2
  // to 4 columns, or if maxImprovingBatches is below 1. `problem` must outlive
  // the move type.
  SqlMoveType(
      const interface::LocalSearchSolverSpec& solverConfigs,
      const interface::SqlMoveTypeSpec& spec,
      Problem& problem);

  std::string name() const override;

  MoveResult findBestMove(
      const MovesEvaluator& evaluator,
      entities::ContainerId hotContainer,
      MoveStatsAggregator& stats,
      const SearchHints& hints,
      double timeLimit) override;

 private:
  std::string hotContainerParameter_;
  std::function<entities::ContainerId(entities::ObjectId)> getContainer_;
  SqlQuery query_;
  int maxImprovingBatches_;
};

} // namespace facebook::rebalancer
