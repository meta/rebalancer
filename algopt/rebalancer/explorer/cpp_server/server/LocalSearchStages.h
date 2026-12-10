// (c) Meta Platforms, Inc. and affiliates. Confidential and proprietary.

#pragma once

#include "algopt/rebalancer/interface/thrift/gen-cpp2/AssignmentProblem_types.h"
#include "algopt/rebalancer/solver/if/gen-cpp2/packer_types.h"
#include "rebalancer/explorer/if/gen-cpp2/explorer_types.h"

#include <cstdint>
#include <vector>

namespace facebook::rebalancer::explorer {

// The stages of the solution's local search. A stage solver contributes the
// stages its last report summarized; a local search solver contributes one
// stage made from its report. Other solvers have none.
// `tupleCount` bounds the stages' tuple ranges.
std::vector<LocalSearchStage> buildLocalSearchStages(
    const interface::AssignmentSolution& solution,
    const SolverT& solverSpec,
    int32_t tupleCount);

// Up to `maxPoints` steps from `firstStep` to `lastStep`, evenly spaced, with
// both ends kept.
std::vector<int32_t>
sampleSteps(int32_t firstStep, int32_t lastStep, int32_t maxPoints);

} // namespace facebook::rebalancer::explorer
