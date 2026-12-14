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

#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/utils/Util.h"

#include <folly/CPortability.h>

#include <algorithm>
#include <stdexcept>

namespace facebook::rebalancer {

// Apply this transform to each group's penalty before summing them.
enum class ObjectPartitionLookupPenaltyTransform {
  IDENTITY,
  SQUARE,
  STEP,
};

struct ObjectPartitionGroupPenalty {
  enum class Limit { MAX, MIN };

  ObjectPartitionLookupPenaltyTransform transform;
  Limit limit;

  FOLLY_ALWAYS_INLINE double evaluate(
      double deviation,
      const entities::Universe& universe) const {
    return applyTransform(
        limit == Limit::MAX ? deviation : -deviation, universe);
  }

 private:
  FOLLY_ALWAYS_INLINE double applyTransform(
      double signedViolation,
      const entities::Universe& universe) const {
    const double penalty = std::max(0.0, signedViolation);
    switch (transform) {
      case ObjectPartitionLookupPenaltyTransform::IDENTITY:
        return penalty;
      case ObjectPartitionLookupPenaltyTransform::SQUARE:
        return penalty * penalty;
      case ObjectPartitionLookupPenaltyTransform::STEP:
        return universe.getPrecision().isStrictlyGtZero(penalty) ? 1.0 : 0.0;
    }
    throw std::runtime_error(
        "ObjectPartitionLookup: unknown penalty transform");
  }
};

} // namespace facebook::rebalancer
