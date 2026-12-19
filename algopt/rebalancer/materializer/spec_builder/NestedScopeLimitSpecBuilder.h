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

#include "algopt/rebalancer/materializer/spec_builder/SpecBuilder.h"
#include "algopt/rebalancer/materializer/utils/ExpressionBuilder.h"
#include <algopt/rebalancer/entities/Identifiers.h>
#include <algopt/rebalancer/entities/Map.h>
#include <algopt/rebalancer/entities/Partition.h>
#include <algopt/rebalancer/materializer/utils/LimitWrapper.h>

#pragma once

namespace facebook::rebalancer::materializer {

class NestedScopeLimitSpecBuilder : public SpecBuilder {
 public:
  NestedScopeLimitSpecBuilder(
      std::shared_ptr<const entities::Universe> universe,
      interface::NestedScopeLimitSpec spec);

  folly::coro::movable_task<ExprPtr> goalCoro(
      ExpressionBuilder& expressionBuilder) const override;

  folly::coro::movable_task<std::vector<ConstraintInfo>> constraints(
      ExpressionBuilder& expressionBuilder) const override;

  std::string description() const override;

  SpecParameters getSpecInfo() const override;

 private:
  folly::F14FastMap<entities::ScopeItemId, entities::ScopeItemId>
  getInnerToOuterScopeMapping(
      entities::ScopeId outerScopeId,
      entities::ScopeId innerScopeId) const;

  interface::NestedScopeLimitSpec spec_;
};

} // namespace facebook::rebalancer::materializer
