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

#include "algopt/rebalancer/algopt_common/Timer.h"
#include "algopt/rebalancer/solver/iterators/Deduper.h"
#include "algopt/rebalancer/solver/iterators/ExpressionContainersIterator.h"
#include "algopt/rebalancer/solver/iterators/StlWrapper.h"
#include "algopt/rebalancer/solver/iterators/Transform.h"
#include <algopt/rebalancer/solver/solvers/HotContainerSelector.h>

namespace facebook::rebalancer {

namespace {

template <class ContainerQueue>
auto makeExpressionContainerIterators(
    const GlobalObjective::View& objectiveView,
    bool pruneOptimalSubgraphs,
    uint64_t randomSeed) {
  return makeStlWrapperIterators(
      DescendingExpressionContainersTraversal<ContainerQueue>(
          objectiveView,
          /*skipOptimalExpressions=*/true,
          pruneOptimalSubgraphs,
          randomSeed));
}

/**
 * Retrieves containers with the worst objective values for optimization.
 *
 * This function returns containers that need the most improvement based on
 * either object potential sorting or expression-based traversal.
 *
 * @param objectiveView View of the global objective
 * @param randomSeed Seed for random number generation
 * @param assignment Current assignment of objects to containers
 * @param enableObjectPotentialSorting Whether to use object potential for
 * sorting
 * @return [begin, end) iterators over container IDs in optimization-priority
 * order
 */
std::pair<
    AbstractIterator<entities::ContainerId>,
    AbstractIterator<entities::ContainerId>>
resetHotContainerTraversal(
    const GlobalObjective::View& objectiveView,
    uint64_t randomSeed,
    const Assignment& assignment,
    bool enableObjectPotentialSorting,
    bool pruneOptimalSubgraphs,
    bool useIncrementalPriorityQueueV2) {
  if (enableObjectPotentialSorting) {
    if (objectiveView.size() == 0) {
      return makeStlWrapperIterators(std::vector<entities::ContainerId>());
    }
    const std::function<entities::ContainerId(ObjectPotential)> transform =
        [&assignment](
            ObjectPotential objectPotential) -> entities::ContainerId {
      return assignment.getContainer(objectPotential.objectId);
    };
    // TODO: take objects from all objectives in the view
    const auto container = makeDeduperContainer(makeTransformContainer(
        (*objectiveView.begin())->getObjectPotentials(true /* descending */),
        transform));
    return {container.begin(), container.end()};
  }
  return useIncrementalPriorityQueueV2
      ? makeExpressionContainerIterators<ContainerPriorityQueueV2>(
            objectiveView, pruneOptimalSubgraphs, randomSeed)
      : makeExpressionContainerIterators<ContainerPriorityQueueV1>(
            objectiveView, pruneOptimalSubgraphs, randomSeed);
}

/**
 * Finds the worst container that needs optimization.
 *
 * This function iterates through containers and returns the first one that
 * is not in the skip list. If no such container is found in the iterator,
 * it optionally looks for all containers not in the objective.
 *
 * @param problem The optimization problem
 * @param containersIterator Iterator for containers
 * @param containersIteratorEnd End iterator for containers
 * @param skipContainers Set of containers to skip
 * @param exploreMovesFromContainersNotInObjective Whether to consider
 * containers not in objective
 * @return Optional container ID of the worst container, or nullopt if none
 * found
 */
std::optional<entities::ContainerId> findNextHotContainer(
    const Problem& problem,
    AbstractIterator<entities::ContainerId>& containersIterator,
    const AbstractIterator<entities::ContainerId>& containersIteratorEnd,
    const PackerSet<entities::ContainerId>& skipContainers,
    bool exploreMovesFromContainersNotInObjective,
    algopt::Timer& timer) {
  const algopt::TimerScope timerScope(timer);
  while (containersIterator != containersIteratorEnd) {
    const auto container = *containersIterator;
    if (!skipContainers.contains(container)) {
      XLOGF(
          DBG2,
          "Picking Container {} (id: {})",
          problem.containerName(container),
          container);
      return container;
    }
    ++containersIterator;
  }

  if (exploreMovesFromContainersNotInObjective) {
    const auto& allContainers = problem.assignment.getContainers();
    for (auto containerId : allContainers) {
      if (!skipContainers.contains(containerId)) {
        XLOGF(
            DBG2,
            "Picking container {} that is not part of the objective",
            problem.containerName(containerId));
        return containerId;
      }
    }
  }

  return std::nullopt;
}
} // namespace

HotContainerSelector::HotContainerSelector(
    Problem& problem,
    uint64_t randomSeed,
    bool enableObjectPotentialSorting,
    bool exploreMovesFromContainersNotInObjective,
    const GlobalObjective::View& objectiveView,
    const interface::HottestTraversalConfig& traversalConfig)
    : problem_(problem),
      randomSeed_(randomSeed),
      enableObjectPotentialSorting_(enableObjectPotentialSorting),
      exploreMovesFromContainersNotInObjective_(
          exploreMovesFromContainersNotInObjective),
      objectiveView_(objectiveView),
      traversalConfig_{traversalConfig} {
  traversalConfig_.pruneOptimalSubgraphs() =
      *traversalConfig_.pruneOptimalSubgraphs() ||
      problem.configs.rolloutPruneOptimalSubgraphs;
}

std::optional<entities::ContainerId> HotContainerSelector::next(
    const PackerSet<entities::ContainerId>& skipContainers) {
  const bool noMoreContainersToExplore =
      exploreMovesFromContainersNotInObjective_
      ? (skipContainers.size() == problem_.containers.size())
      : (containersIterator_ == containersIteratorEnd_);
  if (noMoreContainersToExplore) {
    return std::nullopt;
  }
  return findNextHotContainer(
      problem_,
      *containersIterator_,
      *containersIteratorEnd_,
      skipContainers,
      exploreMovesFromContainersNotInObjective_,
      findTimer_);
}

void HotContainerSelector::reset() {
  const algopt::TimerScope timerScope(findTimer_);
  auto [begin, end] = resetHotContainerTraversal(
      objectiveView_,
      randomSeed_,
      problem_.assignment,
      enableObjectPotentialSorting_,
      *traversalConfig_.pruneOptimalSubgraphs(),
      problem_.configs.useIncrementalPriorityQueueV2);
  containersIterator_ = std::move(begin);
  containersIteratorEnd_ = std::move(end);

  // update the randomSeed so that if two containers are tied, then
  // tie resolution is dynamic
  randomSeed_ = folly::hash::twang_32from64(randomSeed_);
}

double HotContainerSelector::getFindTime() const {
  return findTimer_.getSeconds();
}

} // namespace facebook::rebalancer
