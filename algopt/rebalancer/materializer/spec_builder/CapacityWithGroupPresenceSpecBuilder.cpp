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

#include "algopt/rebalancer/materializer/spec_builder/CapacityWithGroupPresenceSpecBuilder.h"

#include "algopt/rebalancer/materializer/utils/FilterWrapper.h"
#include "algopt/rebalancer/solver/expressions/ObjectPartitionLookup.h"
#include "algopt/rebalancer/solver/expressions/Operators.h"

#include <folly/MapUtil.h>

namespace facebook::rebalancer::materializer {
namespace {
std::optional<std::vector<entities::GroupId>> getFilteredGroupIds(
    const GroupFilterWrapper& groupFilter) {
  return groupFilter.empty() ? std::nullopt
                             : std::make_optional(groupFilter.getGroupIds());
}

std::optional<std::vector<entities::ScopeItemId>> getFilteredScopeItemIds(
    const ScopeItemFilterWrapper& scopeItemFilter) {
  return scopeItemFilter.empty()
      ? std::nullopt
      : std::make_optional(scopeItemFilter.getScopeItemIds());
}

// Returns numObjects * maxDimensionValue which is an upper bound of the maximum
// possible continuous utilization. Returns 0 if empty or non-positive max.
double computeMaxPossibleUtil(
    size_t numObjects,
    const entities::ObjectScalarDimension& dimension) {
  const auto maxDimValue = dimension.getMaximumValue();
  if (numObjects == 0 || maxDimValue <= 0) {
    return 0.0;
  }
  return static_cast<double>(numObjects) * maxDimValue;
}

// Upper bound on penalty such that per-move penalty change never exceeds
// the minimum nonzero violation change. The 0.5 factor keeps penalty
// strictly subordinate to violations.
// With roundUp: violations are integer-valued, min change is 1.
// Without roundUp: violations can be as small as minPositiveDimValue.
double computePenaltyBound(
    bool roundUpGroupUtil,
    const entities::ObjectScalarDimension& dimension) {
  if (roundUpGroupUtil) {
    return 0.5;
  }
  const auto minPositiveDimValue = dimension.getMinimumPositiveValue();
  if (!minPositiveDimValue.has_value()) {
    return 0.0;
  }
  return 0.5 * std::min(*minPositiveDimValue, 1.0);
}

folly::F14FastMap<entities::ScopeItemId, folly::F14FastSet<entities::GroupId>>
buildScopeItemToAlwaysPresentGroups(
    const entities::Universe& universe,
    entities::ScopeId aggregationScopeId,
    entities::PartitionId aggregationPartitionId,
    const std::map<std::string, std::vector<std::string>>&
        scopeItemToAlwaysPresentGroups) {
  folly::F14FastMap<entities::ScopeItemId, folly::F14FastSet<entities::GroupId>>
      result;
  result.reserve(scopeItemToAlwaysPresentGroups.size());
  for (const auto& [scopeItemName, groupNames] :
       scopeItemToAlwaysPresentGroups) {
    const auto scopeItemId =
        universe.getScopeItemId(aggregationScopeId, scopeItemName);
    auto& groups = result[scopeItemId];
    groups.reserve(groupNames.size());
    for (const auto& groupName : groupNames) {
      groups.insert(universe.getGroupId(aggregationPartitionId, groupName));
    }
  }
  return result;
}

std::shared_ptr<const MinPresenceConfig> buildMinPresenceConfig(
    const entities::Universe& universe,
    const interface::CapacityWithGroupPresenceSpec& spec,
    entities::ScopeId aggregationScopeId,
    entities::PartitionId aggregationPartitionId) {
  folly::F14FastMap<
      interface::GroupUtilMultiplierTarget,
      folly::small_vector<LimitWrapper, 2>>
      groupUtilMultiplierMap;
  if (!spec.groupUtilMultipliers()->empty()) {
    for (const auto& multiplier : *spec.groupUtilMultipliers()) {
      groupUtilMultiplierMap[*multiplier.target()].emplace_back(LimitWrapper(
          universe,
          *multiplier.value(),
          aggregationScopeId,
          aggregationPartitionId));
    }
  } else {
    for (const auto& multiplier : *spec.multiplierList()) {
      groupUtilMultiplierMap[interface::GroupUtilMultiplierTarget::COMMON]
          .emplace_back(LimitWrapper(
              universe,
              multiplier,
              aggregationScopeId,
              aggregationPartitionId));
    }
  }

  return std::make_shared<const MinPresenceConfig>(MinPresenceConfig{
      .groupToPresenceWeight = LimitWrapper(
          universe,
          *spec.groupToPresenceWeight(),
          aggregationScopeId,
          aggregationPartitionId),
      .groupToExtraAdditivePenalty = LimitWrapper(
          universe,
          *spec.groupToExtraAdditivePenalty(),
          aggregationScopeId,
          aggregationPartitionId),
      .groupUtilMultiplierMap = std::move(groupUtilMultiplierMap),
      .scopeItemToAlwaysPresentGroups = buildScopeItemToAlwaysPresentGroups(
          universe,
          aggregationScopeId,
          aggregationPartitionId,
          *spec.scopeItemToAlwaysPresentGroups())});
}

std::vector<UtilMetric> getUtilMetrics(
    const interface::CapacityWithGroupPresenceDefinition& definition) {
  switch (definition) {
    case interface::CapacityWithGroupPresenceDefinition::AFTER:
      return {UtilMetric::AFTER};
    case interface::CapacityWithGroupPresenceDefinition::DURING:
      return {UtilMetric::DURING};
    case interface::CapacityWithGroupPresenceDefinition::DURING_AND_AFTER:
      return {UtilMetric::DURING, UtilMetric::AFTER};
  }
  throw std::runtime_error(
      "Unknown CapacityWithGroupPresenceDefinition: " +
      std::to_string(static_cast<int>(definition)));
}

} // namespace

CapacityWithGroupPresenceSpecBuilder::CapacityWithGroupPresenceSpecBuilder(
    std::shared_ptr<const entities::Universe> universe,
    interface::CapacityWithGroupPresenceSpec spec,
    bool needsContinuousExpressions)
    : SpecBuilder(universe),
      spec_(std::move(spec)),
      needsContinuousExpressions_(needsContinuousExpressions),
      mainScopeId_(universe_->getScopeId(*spec_.scope())),
      mainScope_(universe_->getScope(mainScopeId_)),
      aggregationScopeId_(
          spec_.aggregationScope()
              ? universe_->getScopeId(*spec_.aggregationScope())
              : mainScopeId_),
      dimensionId_(universe_->getDimensionId(*spec_.dimension())),
      dimension_(universe_->getObjects().getDimension(dimensionId_).only()),
      mainPartitionId_(universe_->getPartitionId(*spec_.partition())),
      mainPartition_(universe_->getPartition(mainPartitionId_)),
      aggregationPartitionId_(
          spec_.aggregationPartition()
              ? universe_->getPartitionId(*spec_.aggregationPartition())
              : mainPartitionId_),
      aggregationPartition_(universe_->getPartition(aggregationPartitionId_)),
      capacityLimits_(LimitWrapper(
          *universe_,
          *spec_.scopeItemToLimit(),
          mainScopeId_,
          mainPartitionId_)),
      filteredMainScopeItemIds_(getFilteredScopeItemIds(ScopeItemFilterWrapper(
          *universe_,
          *spec_.scopeItemFilter(),
          mainScopeId_))),
      filteredGroupIds_(getFilteredGroupIds(GroupFilterWrapper(
          *universe_,
          *spec_.groupFilter(),
          mainPartitionId_))),
      minPresenceConfig_(buildMinPresenceConfig(
          *universe_,
          spec_,
          aggregationScopeId_,
          aggregationPartitionId_)),
      penaltyBound_(computePenaltyBound(
          *spec_.roundUpGroupUtilOnScopeItem(),
          dimension_)),
      totalObjectCount_([&]() -> size_t {
        size_t count = 0;
        for (const auto groupId : getRelevantMainGroupIds()) {
          count += mainPartition_.getObjectIds(groupId).size();
        }
        return count;
      }()),
      dimensionScopeDiffersFromAggScope_(
          dimension_.isDynamic() &&
          dimension_.getScopeId() != aggregationScopeId_),
      utilMetrics_(getUtilMetrics(*spec_.definition())) {
  auto throwMsg = [&](const std::string& reason) {
    throw std::runtime_error(
        fmt::format(
            "CapacityWithGroupPresenceSpecBuilder is currently not supported with {}",
            reason));
  };

  auto& objectDimension = universe_->getObjects().getDimension(dimensionId_);
  if (objectDimension.size() > 1) {
    throwMsg("non-scalar dimensions");
  }
  if (objectDimension.hasNegativeValues()) {
    throwMsg("dimensions with negative values");
  }

  if (spec_.intent() ==
          interface::CapacityWithGroupPresenceUsageIntent::PER_SCOPE_ITEM &&
      mainPartitionId_ != aggregationPartitionId_) {
    throw std::runtime_error(
        fmt::format(
            "main partition and aggregation partition must be the same when CapacityWithGroupPresenceUsageIntent is PER_SCOPE_ITEM, but got mainPartition='{}', aggregationPartition='{}'",
            universe_->getEntityName(mainPartitionId_),
            universe_->getEntityName(aggregationPartitionId_)));
  }
}

folly::coro::movable_task<ExprPtr>
CapacityWithGroupPresenceSpecBuilder::goalCoro(
    ExpressionBuilder& expressionBuilder) const {
  co_return getAggregatedConstraintViolation(
      co_await constraints(expressionBuilder), *universe_);
}

folly::coro::movable_task<GoalInfo> CapacityWithGroupPresenceSpecBuilder::goal(
    ExpressionBuilder& expressionBuilder) const {
  co_return getSeparatedConstraintViolation(
      co_await constraints(expressionBuilder), expressionBuilder);
}

folly::coro::movable_task<std::vector<ConstraintInfo>>
CapacityWithGroupPresenceSpecBuilder::constraints(
    ExpressionBuilder& expressionBuilder) const {
  std::vector<ConstraintInfo> allConstraints;
  const auto appendToResult =
      [&](std::vector<ConstraintInfo> metricConstraints) {
        allConstraints.insert(
            allConstraints.end(),
            std::make_move_iterator(metricConstraints.begin()),
            std::make_move_iterator(metricConstraints.end()));
      };

  for (const auto metric : utilMetrics_) {
    switch (*spec_.intent()) {
      case interface::CapacityWithGroupPresenceUsageIntent::PER_SCOPE_ITEM:
        appendToResult(
            co_await scopeItemConstraints(metric, expressionBuilder));
        break;
      case interface::CapacityWithGroupPresenceUsageIntent::
          PER_GROUP_AND_SCOPE_ITEM:
        appendToResult(
            co_await groupAndScopeItemConstraints(metric, expressionBuilder));
        break;
    }
  }
  co_return allConstraints;
}

folly::coro::movable_task<std::vector<ConstraintInfo>>
CapacityWithGroupPresenceSpecBuilder::scopeItemConstraints(
    UtilMetric metric,
    ExpressionBuilder& expressionBuilder) const {
  const auto& scopeItemIds = getRelevantMainScopeItemIds();
  // Aggregation groups are only needed by (and computed for) the optimized
  // path.
  const auto aggregationGroupIds = shouldUseOptimizedPath(metric)
      ? buildAggregationGroupIds(expressionBuilder)
      : nullptr;
  std::vector<ConstraintInfo> constraints;
  constraints.reserve(scopeItemIds.size());
  for (auto mainScopeItemId : scopeItemIds) {
    auto scopeItemUtil = co_await getScopeItemUtil(
        metric, mainScopeItemId, expressionBuilder, aggregationGroupIds);
    auto constraintExpr = getConstraintExpr(
        mainScopeItemId, /*mainGroupIdOpt=*/std::nullopt, scopeItemUtil.util);
    auto additionalPenaltyExpr = getAdditionalPenaltyExpr(
        /*mainGroupIdOpt=*/std::nullopt, scopeItemUtil.penaltyUtil);
    constraints.emplace_back(
        std::move(constraintExpr), std::move(additionalPenaltyExpr));
  }

  co_return constraints;
}

ExprPtr CapacityWithGroupPresenceSpecBuilder::getConstraintExpr(
    entities::ScopeItemId mainScopeItemId,
    std::optional<entities::GroupId> mainGroupIdOpt,
    const ExprPtr& util) const {
  const auto limit = getEffectiveCapacityLimit(mainScopeItemId, mainGroupIdOpt);
  switch (*spec_.bound()) {
    case interface::CapacityWithGroupPresenceBound::MAX:
      return (util - limit);
    case interface::CapacityWithGroupPresenceBound::MIN:
      return (limit - util);
  }
  throw std::runtime_error("Unknown bound type");
}

double CapacityWithGroupPresenceSpecBuilder::getEffectiveCapacityLimit(
    entities::ScopeItemId mainScopeItemId,
    std::optional<entities::GroupId> mainGroupIdOpt) const {
  auto limit = mainGroupIdOpt
      ? capacityLimits_.getLimit(mainScopeItemId, *mainGroupIdOpt)
      : capacityLimits_.getLimit(mainScopeItemId);
  if (capacityLimits_.getType() == interface::LimitType::RELATIVE) {
    limit *= mainScope_.getDimension(dimensionId_).getValue(mainScopeItemId);
  }
  return limit;
}

ExprPtr CapacityWithGroupPresenceSpecBuilder::getAdditionalPenaltyExpr(
    std::optional<entities::GroupId> mainGroupIdOpt,
    const ExprPtr& penaltyUtil) const {
  if (penaltyUtil == nullptr) {
    return nullptr;
  }

  // if Util(G, S) is the utilization of a group G in a scopeItem S with
  // roundUp and GroupToPresenceWeight included (i.e, Util(G,S) is the
  // 'scopeItemUtil' computed above), then U'(G, S) <= U(G, S), where
  // U'(G, S) >= 0 is the scope item utilization computed by ignoring
  // roundUp and GroupToPresenceWeight.
  // We want additional penalty expressions such that the penalty expression
  // is continuous, it remains positive when the constraint is broken, and
  // also incentivizes moves in the same direction as that is needed to fix
  // the broken constraint.

  const auto normFactor = [&]() -> double {
    switch (*spec_.continuousPenaltyType()) {
      case interface::ContinuousPenaltyType::CONTINUOUS_UTILIZATION:
        return 1.0;
      case interface::ContinuousPenaltyType::
          NORMALIZED_CONTINUOUS_UTILIZATION: {
        if (penaltyBound_ == 0.0) {
          return 0.0;
        }
        const auto numObjects = mainGroupIdOpt.has_value()
            ? mainPartition_.getObjectIds(*mainGroupIdOpt).size()
            : totalObjectCount_;
        const auto maxPossibleUtil =
            computeMaxPossibleUtil(numObjects, dimension_);
        return maxPossibleUtil == 0 ? 0.0 : penaltyBound_ / maxPossibleUtil;
      }
    }
  }();

  if (normFactor == 0.0) {
    return nullptr;
  }

  switch (*spec_.bound()) {
    case interface::CapacityWithGroupPresenceBound::MAX:
    case interface::CapacityWithGroupPresenceBound::MIN:
      return normFactor == 1.0 ? penaltyUtil : penaltyUtil * normFactor;
  }

  throw std::runtime_error("Unknown bound type");
}

folly::coro::movable_task<std::vector<ConstraintInfo>>
CapacityWithGroupPresenceSpecBuilder::groupAndScopeItemConstraints(
    UtilMetric metric,
    ExpressionBuilder& expressionBuilder) const {
  const auto& scopeItemIds = getRelevantMainScopeItemIds();
  const auto& mainGroupIds = getRelevantMainGroupIds();
  const auto numGroups = mainGroupIds.size();
  const auto totalPairs = scopeItemIds.size() * numGroups;
  const auto optimized = shouldUseOptimizedPath(metric);

  std::vector<size_t> nonZeroPairs;
  const auto isMinBound =
      *spec_.bound() == interface::CapacityWithGroupPresenceBound::MIN;
  if (isMinBound) {
    for (size_t pairIdx = 0; pairIdx < totalPairs; ++pairIdx) {
      const auto mainScopeItemId = scopeItemIds[pairIdx / numGroups];
      const auto mainGroupId = mainGroupIds[pairIdx % numGroups];
      if (getEffectiveCapacityLimit(mainScopeItemId, mainGroupId) > 0.0) {
        nonZeroPairs.push_back(pairIdx);
      }
    }
  }

  std::vector<ConstraintInfo> constraints(
      isMinBound ? nonZeroPairs.size() : totalPairs, ConstraintInfo{nullptr});
  co_await CoroUtils::runEachTaskBatched<size_t>(
      0,
      constraints.size(),
      [&](size_t constraintIdx) -> folly::coro::movable_task<void> {
        const auto pairIdx =
            isMinBound ? nonZeroPairs[constraintIdx] : constraintIdx;
        const auto mainScopeItemId = scopeItemIds[pairIdx / numGroups];
        const auto mainGroupId = mainGroupIds[pairIdx % numGroups];

        // When optimized=true, aggregate using this mainGroup's aggregation
        // groups and ObjectPartitionLookupWithMinPresence expressions
        const auto groupScopeItemUtil = optimized
            ? co_await getScopeItemUtil(
                  metric,
                  mainScopeItemId,
                  expressionBuilder,
                  expressionBuilder.getNestedImage(
                      mainPartitionId_, aggregationPartitionId_, mainGroupId))
            : co_await getGroupUtilInMainScopeItem(
                  metric, mainGroupId, mainScopeItemId, expressionBuilder);

        auto constraintExpr = getConstraintExpr(
            mainScopeItemId, mainGroupId, groupScopeItemUtil.util);
        auto additionalPenaltyExpr = getAdditionalPenaltyExpr(
            mainGroupId, groupScopeItemUtil.penaltyUtil);
        constraints[constraintIdx] = ConstraintInfo{
            std::move(constraintExpr), std::move(additionalPenaltyExpr)};
      });

  co_return constraints;
}

CapacityWithGroupPresenceSpecBuilder::UtilExprs
CapacityWithGroupPresenceSpecBuilder::zeroUtilExprs() const {
  // `penaltyUtil` is not needed if `needsContinuousExpressions_` is false.
  return UtilExprs{
      .util = const_expr(0, *universe_),
      .penaltyUtil =
          needsContinuousExpressions_ ? const_expr(0, *universe_) : nullptr};
}

void CapacityWithGroupPresenceSpecBuilder::addUtilExprs(
    UtilExprs& acc,
    UtilExprs contribution) {
  acc.util += std::move(contribution.util);
  if (acc.penaltyUtil != nullptr && contribution.penaltyUtil != nullptr) {
    acc.penaltyUtil += std::move(contribution.penaltyUtil);
  }
}

folly::coro::movable_task<CapacityWithGroupPresenceSpecBuilder::UtilExprs>
CapacityWithGroupPresenceSpecBuilder::getScopeItemUtil(
    UtilMetric metric,
    entities::ScopeItemId mainScopeItemId,
    ExpressionBuilder& expressionBuilder,
    const std::shared_ptr<const entities::Set<entities::GroupId>>&
        aggregationGroupIds) const {
  if (shouldUseOptimizedPath(metric)) {
    if (!aggregationGroupIds || aggregationGroupIds->empty()) {
      co_return zeroUtilExprs();
    }
    const auto& dimension =
        universe_->getObjects().getDimension(dimensionId_).only();
    co_return dimension.isDynamic()
        ? buildOptimizedScopeItemUtilExprForDynamicDimension(
              metric, mainScopeItemId, expressionBuilder, aggregationGroupIds)
        : buildOptimizedScopeItemUtilExprForStaticDimension(
              metric, mainScopeItemId, expressionBuilder, aggregationGroupIds);
  }

  auto utilExprs = zeroUtilExprs();
  for (auto mainGroupId : getRelevantMainGroupIds()) {
    addUtilExprs(
        utilExprs,
        co_await getGroupUtilInMainScopeItem(
            metric, mainGroupId, mainScopeItemId, expressionBuilder));
  }

  co_return utilExprs;
}

bool CapacityWithGroupPresenceSpecBuilder::shouldUseOptimizedPath(
    UtilMetric metric) const {
  const auto& dimension =
      universe_->getObjects().getDimension(dimensionId_).only();

  // Don't use the optimized expression if:
  // - we are using optimal solver
  // - the dimension is routing-config based
  if (!needsContinuousExpressions_ || dimension.isRoutingConfigBased()) {
    return false;
  }
  // ObjectPartitionLookup cannot represent DURING (via initialDuringObjects)
  // when a dynamic dimension is defined on a scope differing from the
  // aggregation scope, so fall back to the unoptimized path in that case.
  if (metric == UtilMetric::DURING && dimensionScopeDiffersFromAggScope_) {
    return false;
  }
  return true;
}

std::shared_ptr<const entities::Set<entities::GroupId>>
CapacityWithGroupPresenceSpecBuilder::buildAggregationGroupIds(
    ExpressionBuilder& expressionBuilder) const {
  entities::Set<entities::GroupId> aggregationGroupIds;
  for (const auto mainGroupId : getRelevantMainGroupIds()) {
    const auto& nestedGroupIds = expressionBuilder.getNestedImage(
        mainPartitionId_, aggregationPartitionId_, mainGroupId);
    aggregationGroupIds.insert(nestedGroupIds->begin(), nestedGroupIds->end());
  }
  return std::make_shared<const entities::Set<entities::GroupId>>(
      std::move(aggregationGroupIds));
}

CapacityWithGroupPresenceSpecBuilder::UtilExprs
CapacityWithGroupPresenceSpecBuilder::createGroupUtilExpr(
    UtilMetric metric,
    ExprPtr objectPartition,
    entities::ScopeItemId aggregationScopeItemId,
    const Assignment& updatedInitialAssignment) const {
  PackerSet<entities::ObjectId> initialDuringObjects;
  if (metric == UtilMetric::DURING) {
    for (auto containerId : universe_->getScope(aggregationScopeId_)
                                .getContainerIds(aggregationScopeItemId)) {
      for (auto objectId :
           universe_->getContainers().getInitialObjectIds(containerId)) {
        initialDuringObjects.insert(objectId);
      }
    }
  }
  // The constraint lookup and its penalty lookup are two reads of the SAME
  // objectPartition, so it is captured by reference and intentionally not moved
  // -- both makeLookup() calls must share it. (Don't add std::move here.)
  const auto makeLookup = [&](bool makeContinuousPenaltyTerm) -> ExprPtr {
    return std::make_shared<ObjectPartitionLookupWithMinPresence>(
        objectPartition,
        universe_->getScope(aggregationScopeId_)
            .getContainerIdsPtr(aggregationScopeItemId),
        aggregationScopeId_,
        aggregationScopeItemId,
        updatedInitialAssignment,
        /*groupLimitOverrides=*/PackerMap<entities::GroupId, double>{},
        initialDuringObjects,
        /*defaultGroupLimitOverride=*/std::nullopt,
        /*penaltyTransform=*/
        ObjectPartitionLookupPenaltyTransform::IDENTITY,
        /*groupsAllowed=*/0,
        // The util node is always MAX (it computes the raw scope-item util,
        // direction-agnostic). Only the continuous-penalty node carries the
        // spec's bound for different gating behaviors.
        makeContinuousPenaltyTerm &&
                *spec_.bound() == interface::CapacityWithGroupPresenceBound::MIN
            ? ObjectPartitionLookup<
                  ObjectPartitionLookupWithMinPresencePolicy>::Bound::MIN
            : ObjectPartitionLookup<
                  ObjectPartitionLookupWithMinPresencePolicy>::Bound::MAX,
        ObjectPartitionLookupWithMinPresencePolicy::Data(
            minPresenceConfig_,
            makeContinuousPenaltyTerm,
            *spec_.roundUpGroupUtilOnScopeItem()));
  };

  return UtilExprs{
      .util = makeLookup(/*makeContinuousPenaltyTerm=*/false),
      .penaltyUtil = needsContinuousExpressions_
          ? makeLookup(/*makeContinuousPenaltyTerm=*/true)
          : nullptr};
}

CapacityWithGroupPresenceSpecBuilder::UtilExprs
CapacityWithGroupPresenceSpecBuilder::
    buildOptimizedScopeItemUtilExprForStaticDimension(
        UtilMetric metric,
        const entities::ScopeItemId& mainScopeItemId,
        ExpressionBuilder& expressionBuilder,
        const std::shared_ptr<const entities::Set<entities::GroupId>>&
            aggregationGroupIds) const {
  auto utilExprs = zeroUtilExprs();
  auto objectPartition = expressionBuilder.getObjectPartition(
      /*groupLimits=*/{},
      dimensionId_,
      aggregationPartitionId_,
      /*normalizeByGroupSize=*/false,
      /*scopeParams=*/std::nullopt,
      aggregationGroupIds);

  for (const auto& aggregationScopeItemId : expressionBuilder.getNestedImage(
           mainScopeId_, aggregationScopeId_, mainScopeItemId)) {
    addUtilExprs(
        utilExprs,
        createGroupUtilExpr(
            metric,
            objectPartition,
            aggregationScopeItemId,
            expressionBuilder.getUpdatedInitialAssignment()));
  }

  return utilExprs;
}

CapacityWithGroupPresenceSpecBuilder::UtilExprs
CapacityWithGroupPresenceSpecBuilder::
    buildOptimizedScopeItemUtilExprForDynamicDimension(
        UtilMetric metric,
        const entities::ScopeItemId& mainScopeItemId,
        ExpressionBuilder& expressionBuilder,
        const std::shared_ptr<const entities::Set<entities::GroupId>>&
            aggregationGroupIds) const {
  auto utilExprs = zeroUtilExprs();

  for (const auto& aggregationScopeItemId : expressionBuilder.getNestedImage(
           mainScopeId_, aggregationScopeId_, mainScopeItemId)) {
    auto utilScopeParams = materializer::ExpressionBuilder::ScopeParams{
        .scopeId = aggregationScopeId_, .scopeItemId = aggregationScopeItemId};
    auto objectPartition = expressionBuilder.getObjectPartition(
        {},
        dimensionId_,
        aggregationPartitionId_,
        false,
        std::move(utilScopeParams),
        aggregationGroupIds);

    addUtilExprs(
        utilExprs,
        createGroupUtilExpr(
            metric,
            std::move(objectPartition),
            aggregationScopeItemId,
            expressionBuilder.getUpdatedInitialAssignment()));
  }

  return utilExprs;
}

folly::coro::movable_task<CapacityWithGroupPresenceSpecBuilder::UtilExprs>
CapacityWithGroupPresenceSpecBuilder::getGroupUtilInMainScopeItem(
    UtilMetric metric,
    entities::GroupId mainGroupId,
    entities::ScopeItemId mainScopeItemId,
    ExpressionBuilder& expressionBuilder) const {
  const auto& aggregationScopeItemIds = expressionBuilder.getNestedImage(
      mainScopeId_, aggregationScopeId_, mainScopeItemId);
  const auto& aggregationGroupIds = expressionBuilder.getNestedImage(
      mainPartitionId_, aggregationPartitionId_, mainGroupId);

  auto utilExprs = zeroUtilExprs();
  for (auto aggregationScopeItemId : aggregationScopeItemIds) {
    for (auto aggregationGroupId : *aggregationGroupIds) {
      addUtilExprs(
          utilExprs,
          co_await getGroupUtilContributionToScopeItemUtil(
              metric,
              aggregationGroupId,
              aggregationScopeItemId,
              expressionBuilder));
    }
  }
  co_return utilExprs;
}

folly::coro::movable_task<CapacityWithGroupPresenceSpecBuilder::UtilExprs>
CapacityWithGroupPresenceSpecBuilder::getGroupUtilContributionToScopeItemUtil(
    UtilMetric metric,
    entities::GroupId aggregationGroupId,
    entities::ScopeItemId aggregationScopeItemId,
    ExpressionBuilder& expressionBuilder) const {
  auto actualGroupUtilInScopeItem = co_await expressionBuilder.getAbsoluteUtil(
      metric,
      dimensionId_,
      aggregationScopeId_,
      aggregationScopeItemId,
      aggregationPartitionId_,
      aggregationGroupId);
  // Snapshot the raw util for the continuous penalty term before the weighting
  // and rounding below mutate the util expression. Null when the penalty term
  // is not needed (e.g. the optimal solver).
  ExprPtr unweightedPenalty = needsContinuousExpressions_
      ? folly::copy(actualGroupUtilInScopeItem)
      : nullptr;

  const auto presenceWeight =
      minPresenceConfig_->groupToPresenceWeight.getLimit(
          aggregationScopeItemId, aggregationGroupId);
  auto minContributionToUtil =
      isGroupAlwaysPresent(aggregationScopeItemId, aggregationGroupId)
      ? const_expr(presenceWeight, *universe_)
      : presenceWeight * step(actualGroupUtilInScopeItem);

  // Apply multipliers which targets to presence weight.
  minContributionToUtil = getWeightedExpr(
      minContributionToUtil,
      aggregationGroupId,
      aggregationScopeItemId,
      {interface::GroupUtilMultiplierTarget::PRESENCE_WEIGHT,
       interface::GroupUtilMultiplierTarget::COMMON},
      *spec_.roundUpGroupUtilOnScopeItem());
  // Apply multipliers which targets to actual util.
  actualGroupUtilInScopeItem = getWeightedExpr(
      actualGroupUtilInScopeItem,
      aggregationGroupId,
      aggregationScopeItemId,
      {interface::GroupUtilMultiplierTarget::UTILIZATION,
       interface::GroupUtilMultiplierTarget::COMMON},
      *spec_.roundUpGroupUtilOnScopeItem());
  auto finalUtil = max(minContributionToUtil, actualGroupUtilInScopeItem);

  if (unweightedPenalty == nullptr) {
    co_return UtilExprs{.util = std::move(finalUtil), .penaltyUtil = nullptr};
  }

  const auto extraAdditivePenalty =
      minPresenceConfig_->groupToExtraAdditivePenalty.getLimit(
          aggregationScopeItemId, aggregationGroupId);
  if (!universe_->getPrecision().isEqual(extraAdditivePenalty, 0.0)) {
    unweightedPenalty = max(unweightedPenalty + extraAdditivePenalty, 0.0);
  }
  auto penaltyUtil = getWeightedExpr(
      unweightedPenalty,
      aggregationGroupId,
      aggregationScopeItemId,
      {interface::GroupUtilMultiplierTarget::PRESENCE_WEIGHT,
       interface::GroupUtilMultiplierTarget::UTILIZATION,
       interface::GroupUtilMultiplierTarget::COMMON});
  // Gate the penalty off once the group util is at boundary.
  switch (*spec_.bound()) {
    case interface::CapacityWithGroupPresenceBound::MAX:
      penaltyUtil = product(
          step(
              finalUtil -
              const_expr(
                  expressionBuilder.getLowerBound(*finalUtil), *universe_)),
          std::move(penaltyUtil));
      break;
    case interface::CapacityWithGroupPresenceBound::MIN: {
      // Subtract from penaltyUtil's OWN upper bound: keeps the complement
      // non-negative for any multipliers/extra and normalized like MAX.
      auto finalUtilUpperBound =
          const_expr(expressionBuilder.getUpperBound(*finalUtil), *universe_);
      auto penaltyUpperBound =
          const_expr(expressionBuilder.getUpperBound(*penaltyUtil), *universe_);
      penaltyUtil = product(
          step(finalUtilUpperBound - finalUtil),
          penaltyUpperBound - std::move(penaltyUtil));
      break;
    }
  }

  co_return UtilExprs{
      .util = std::move(finalUtil), .penaltyUtil = std::move(penaltyUtil)};
}

ExprPtr CapacityWithGroupPresenceSpecBuilder::getWeightedExpr(
    ExprPtr& expr,
    entities::GroupId aggregationGroupId,
    entities::ScopeItemId aggregationScopeItemId,
    const std::vector<interface::GroupUtilMultiplierTarget>& targets,
    bool applyCeilAfterEach) const {
  if (applyCeilAfterEach) {
    expr = ceil(expr);
  }
  auto weightedExpr = 1 * expr;
  for (const auto& target : targets) {
    for (const auto& multiplier : folly::get_default(
             minPresenceConfig_->groupUtilMultiplierMap, target, {})) {
      auto weight =
          multiplier.getLimit(aggregationScopeItemId, aggregationGroupId);
      if (universe_->getPrecision().isEqual(weight, 0)) {
        return const_expr(0, *universe_);
      }

      weightedExpr *= weight;
      if (applyCeilAfterEach) {
        weightedExpr = ceil(weightedExpr);
      }
    }
  }

  return weightedExpr;
}

const std::vector<entities::GroupId>&
CapacityWithGroupPresenceSpecBuilder::getRelevantMainGroupIds() const {
  return filteredGroupIds_.has_value() ? *filteredGroupIds_
                                       : mainPartition_.getGroupIds();
}

const std::vector<entities::ScopeItemId>&
CapacityWithGroupPresenceSpecBuilder::getRelevantMainScopeItemIds() const {
  return filteredMainScopeItemIds_.has_value() ? *filteredMainScopeItemIds_
                                               : mainScope_.getScopeItemIds();
}

bool CapacityWithGroupPresenceSpecBuilder::isGroupAlwaysPresent(
    entities::ScopeItemId aggregationScopeItemId,
    entities::GroupId aggregationGroupId) const {
  const auto* presentGroups = folly::get_ptr(
      minPresenceConfig_->scopeItemToAlwaysPresentGroups,
      aggregationScopeItemId);
  return presentGroups && presentGroups->contains(aggregationGroupId);
}

std::string CapacityWithGroupPresenceSpecBuilder::description() const {
  return fmt::format(
      "Capacity with group presence {} ({}) w.r.t. dimension '{}', partition '{}' (aggregationPartition '{}'), scope '{}' (aggregationScope '{}'), bound '{}', roundUp = {}",
      apache::thrift::util::enumNameSafe(*spec_.intent()),
      apache::thrift::util::enumNameSafe(*spec_.definition()),
      *spec_.dimension(),
      *spec_.partition(),
      spec_.aggregationPartition().value_or(*spec_.partition()),
      *spec_.scope(),
      spec_.aggregationScope().value_or(*spec_.scope()),
      apache::thrift::util::enumNameSafe(*spec_.bound()),
      *spec_.roundUpGroupUtilOnScopeItem() ? "true" : "false");
}

SpecParameters CapacityWithGroupPresenceSpecBuilder::getSpecInfo() const {
  SpecParameters info;
  info.name = *spec_.name();
  info.scope = *spec_.scope();
  info.partition = *spec_.partition();
  info.dimension = *spec_.dimension();
  info.definition = apache::thrift::util::enumNameSafe(*spec_.definition());
  info.limitType =
      apache::thrift::util::enumNameSafe(*spec_.scopeItemToLimit()->type());
  return info;
}

} // namespace facebook::rebalancer::materializer
