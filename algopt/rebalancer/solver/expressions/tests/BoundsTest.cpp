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

#include "algopt/rebalancer/entities/builders/AsyncUniverseBuilder.h"
#include "algopt/rebalancer/entities/builders/DimensionsBuilder.h"
#include "algopt/rebalancer/solver/expressions/LinearSum.h"
#include "algopt/rebalancer/solver/expressions/ObjectPartition.h"
#include "algopt/rebalancer/solver/expressions/ObjectPartitionLookup.h"
#include "algopt/rebalancer/solver/expressions/Operators.h"
#include "algopt/rebalancer/solver/expressions/tests/ExpressionTestsBase.h"
#include "algopt/rebalancer/solver/tests/ExprProblemCreation.h"
#include "algopt/rebalancer/solver/utils/Assignment.h"

#include <fmt/format.h>
#include <folly/container/irange.h>
#include <folly/coro/BlockingWait.h>
#include <folly/coro/GtestHelpers.h>
#include <gtest/gtest.h>

namespace facebook::rebalancer::packer::tests {

class BoundsTest : public ExpressionTestsBase,
                   public ::testing::WithParamInterface<bool> {
 protected:
  void SetUp() override {
    folly::coro::blockingWait(setUpUniverse());
  }

  folly::coro::movable_task<void> setUpUniverse() {
    constexpr int kObjectCount = 10;
    constexpr int kGroupCount = 10;

    // Set up initial assignment
    // object i is assigned to container0 if i in {1, 5, 7, 9}, else container1
    entities::Map<std::string, std::vector<std::string>> initialAssignment;
    initialAssignment["container0"] = {};
    initialAssignment["container1"] = {};
    for (const auto i : folly::irange(kObjectCount)) {
      const auto objectName = fmt::format("object{}", i);
      if (i == 1 || i == 5 || i == 7 || i == 9) {
        initialAssignment["container0"].push_back(objectName);
      } else {
        initialAssignment["container1"].push_back(objectName);
      }
    }
    for (const auto i : folly::irange(kLargeGroupCount)) {
      initialAssignment["container1"].push_back(
          fmt::format("object{}", kObjectCount + i));
    }
    universeBuilder_.setInitialAssignment(initialAssignment);

    // object i is in group i, for all i not in {1, 7}. Object 1 is in group 2
    // and object 7 is in group 8
    entities::Map<std::string, std::vector<std::string>> groupToObjects;
    for (const auto i : folly::irange(kGroupCount)) {
      const auto groupName = fmt::format("group{}", i);
      if (i == 1 || i == 7) {
        groupToObjects[groupName] = {};
      } else if (i == 2) {
        groupToObjects[groupName] = {"object1", "object2"};
      } else if (i == 8) {
        groupToObjects[groupName] = {"object7", "object8"};
      } else {
        groupToObjects[groupName] = {fmt::format("object{}", i)};
      }
    }
    co_await addPartition("partition1", groupToObjects);

    entities::Map<std::string, std::vector<std::string>> largeGroupToObjects;
    for (const auto i : folly::irange(kLargeGroupCount)) {
      largeGroupToObjects[fmt::format("largeGroup{}", i)] = {
          fmt::format("object{}", kObjectCount + i)};
    }
    co_await addPartition("largePartition", largeGroupToObjects);

    // Create object dimension
    // objects 1 and 9 have negative weight; object 7 has weight 3; rest all
    // have weight 1
    constexpr double kDefaultValue = 1.0;
    entities::ObjectIdToDoubleMap objectToWeight(
        kObjectCount + kLargeGroupCount,
        kDefaultValue,
        /*expectedNonDefaultSize=*/3);
    objectToWeight.emplace(object(1), -2);
    objectToWeight.emplace(object(9), -1);
    objectToWeight.emplace(object(7), 3);

    co_await addObjectDimension(
        "object_weight",
        entities::ObjectDimensionData{
            std::make_unique<const entities::ObjectDimension>(
                std::move(objectToWeight))});

    // Create scope with one scope item containing container0
    co_await addScope(
        "scope1",
        entities::Map<std::string, std::vector<std::string>>{
            {"scopeItem0", {"container0"}}});

    universe_ = buildUniverse();
  }

  folly::coro::movable_task<ExprPtr> createObjectPartitionLookup(
      ObjectPartitionLookupDefault::Bound boundType) {
    constexpr int kGroupCount = 10;

    const auto partition1Id = partitionId("partition1");
    const auto objectWeightDimensionId = dimensionId("object_weight");
    const auto container0 = container(0);
    const auto scope1Id = scopeId("scope1");
    const auto scopeItem0 = scopeItemId(scope1Id, "scopeItem0");

    // Create group limits (all zeros)
    PackerMap<entities::GroupId, double> groupLimits;
    for (const auto i : folly::irange(kGroupCount)) {
      const auto gId = groupId(partition1Id, fmt::format("group{}", i));
      groupLimits[gId] = 0;
    }

    // Create ObjectPartition
    auto objectPartition = std::make_shared<ObjectPartition>(
        std::make_shared<const PartitionInfo>(*universe_, partition1Id),
        objectWeightDimensionId,
        groupLimits);

    // Create ObjectPartitionLookup
    Assignment assignment(universe_->getContainers().getInitialAssignment());
    auto expression = std::make_shared<ObjectPartitionLookupDefault>(
        objectPartition,
        std::make_shared<PackerSet<entities::ContainerId>>(
            PackerSet<entities::ContainerId>{
                container0}) /* lookupContainers */,
        scope1Id,
        scopeItem0,
        assignment,
        PackerMap<entities::GroupId, double>({}) /* groupLimitOverrides */,
        PackerSet<entities::ObjectId>(
            {object(1),
             object(5),
             object(7),
             object(9)}) /* initialDuringObjects */,
        std::nullopt,
        ObjectPartitionLookupPenaltyTransform::IDENTITY,
        0 /* groupsAllowed */,
        boundType);

    co_return expression;
  }

  Bounds computeBounds(
      const PackerMap<std::shared_ptr<Expression>, double>& exprToCoef) {
    const auto p = createTestProblem(
        universe_,
        {std::make_shared<LinearSum>(*universe_, 0, exprToCoef)},
        std::make_shared<LinearSum>(*universe_, 0),
        {},
        {},
        /*performInitialFullApply=*/true,
        /*enableParallelizedBoundsComputing=*/GetParam());
    Context context;
    return p->objective.getFirstObjective()->lowerAndUpperBounds(context);
  }

  static constexpr int kLargeGroupCount = 20'000;

  std::shared_ptr<const entities::Universe> universe_;
};

CO_TEST_P(BoundsTest, ObjectPartitionLookupBasicMax) {
  const auto partitionLookup = co_await createObjectPartitionLookup(
      ObjectPartitionLookupDefault::Bound::MAX);

  const auto [lb, ub] = computeBounds({{partitionLookup, 1}});
  // expected lowerBound is penalty because of all negative weighted objects
  // and all positive weighted initialDuringObjects = 1 (because of object 5)
  // + 3 (because of object {7}) = 4;
  EXPECT_NEAR(lb, 4.0, 1e-8);

  // expected upperBound is penalty because of all the positive weighted
  // objects and negative weighted initialDuringObjects = 5
  // (because of objects in {0, 3, 4, 5, 6}) + 0 (because of objects {1, 2} in
  // group 2) + 4 (because of objects {7, 8} in
  // group 8)
  EXPECT_NEAR(ub, 9.0, 1e-8);
}

CO_TEST_P(BoundsTest, ObjectPartitionLookupBasicMin) {
  const auto partitionLookup = co_await createObjectPartitionLookup(
      ObjectPartitionLookupDefault::Bound::MIN);

  const auto [lb, ub] = computeBounds({{partitionLookup, 1}});
  // expected lowerBound is penalty because of all positive weighted objects
  // and all negative weighted initialDuringObjects = 1 (because of objects
  // {1,2} in group2) + 1 (because of object {9}) = 2;
  EXPECT_NEAR(lb, 2.0, 1e-8);

  // expected upperBound is penalty because of all the negative weighted
  // objects and positive weighted initialDuringObjects = 2 (because of
  // objects {1,2} in group2) + 1 (because of object {9}) = 3;
  EXPECT_NEAR(ub, 3.0, 1e-8);
}

CO_TEST_P(BoundsTest, LookupsWithOwnPartitions) {
  PackerMap<std::shared_ptr<Expression>, double> exprToCoef;
  for (const auto _ : folly::irange(100)) {
    auto partitionLookup = co_await createObjectPartitionLookup(
        ObjectPartitionLookupDefault::Bound::MIN);
    exprToCoef.emplace(std::move(partitionLookup), 1);
  }

  const auto [lb, ub] = computeBounds(exprToCoef);
  EXPECT_EQ(lb, 200);
  EXPECT_EQ(ub, 300);
}

// The lookups share the bounds that largePartition saves. Under TSAN, the
// Parallel case catches a race on that cache. With far fewer groups, the first
// lookup finishes before other threads start, and TSAN sees no race.
TEST_P(BoundsTest, LookupsSharingOnePartition) {
  constexpr int kLookupCount = 20;
  const auto largePartition = object_partition(
      std::make_shared<const PartitionInfo>(
          *universe_, partitionId("largePartition")),
      dimensionId("object_weight"),
      {});
  const auto scope1Id = scopeId("scope1");
  const auto scopeItem0 = scopeItemId(scope1Id, "scopeItem0");
  const Assignment assignment(
      universe_->getContainers().getInitialAssignment());
  PackerMap<std::shared_ptr<Expression>, double> exprToCoef;
  for (const auto _ : folly::irange(kLookupCount)) {
    exprToCoef.emplace(
        object_partition_lookup(
            largePartition,
            universe_->getScope(scope1Id).getContainerIdsPtr(scopeItem0),
            scope1Id,
            scopeItem0,
            assignment),
        1);
  }

  // Each large group has one object of weight 1 and limit 0: [0, 1] per lookup.
  const auto [lb, ub] = computeBounds(exprToCoef);
  EXPECT_EQ(lb, 0);
  EXPECT_EQ(ub, kLookupCount * kLargeGroupCount);
}

INSTANTIATE_TEST_SUITE_P(
    SerialAndParallel,
    BoundsTest,
    ::testing::Bool(),
    [](const ::testing::TestParamInfo<bool>& info) {
      return info.param ? "Parallel" : "Serial";
    });
} // namespace facebook::rebalancer::packer::tests
