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

#include "algopt/rebalancer/materializer/spec_builder/LogicalAndSpecBuilder.h"

#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/materializer/spec_builder/GenericSpecBuilder.h"
#include "algopt/rebalancer/solver/expressions/Operators.h"

#include <folly/String.h>

#include <iterator>

using namespace facebook::rebalancer::entities;

namespace facebook::rebalancer::materializer {

LogicalAndSpecBuilder::LogicalAndSpecBuilder(
    std::shared_ptr<const Universe> universe,
    interface::LogicalAndSpec spec)
    : SpecBuilder(std::move(universe)), spec_(std::move(spec)) {}

folly::coro::movable_task<std::vector<ConstraintInfo>>
LogicalAndSpecBuilder::constraints(ExpressionBuilder& expressionBuilder) const {
  // An AND of no specs is vacuously true.
  if (spec_.genericSpecs()->empty()) {
    co_return std::vector<ConstraintInfo>{};
  }
  // The "and" condition means all of genericSpecs must be satisfied, so every
  // component of every nested spec is a component of its own, as if the nested
  // specs were added as separate constraints.
  std::vector<ConstraintInfo> constraints;
  for (auto& spec : *spec_.genericSpecs()) {
    const GenericSpecBuilder builder(universe_, spec);
    auto nestedConstraints = co_await builder.constraints(expressionBuilder);
    constraints.insert(
        constraints.end(),
        std::make_move_iterator(nestedConstraints.begin()),
        std::make_move_iterator(nestedConstraints.end()));
  }
  co_return constraints;
}

folly::coro::movable_task<ExprPtr> LogicalAndSpecBuilder::goalCoro(
    ExpressionBuilder& /* expressionBuilder */) const {
  throw std::runtime_error("LogicalAndSpec not supported as a goal");
}

std::string LogicalAndSpecBuilder::description() const {
  std::vector<std::string> descriptions;
  for (auto& spec : *spec_.genericSpecs()) {
    const GenericSpecBuilder builder(universe_, spec);
    auto description = builder.description();
    descriptions.push_back(description);
  }
  return fmt::format(
      "ANDed generic specs: {}", folly::join(" AND ", descriptions));
}

SpecParameters LogicalAndSpecBuilder::getSpecInfo() const {
  return SpecParameters{
      .name = *spec_.name(),
      .size = static_cast<int>(spec_.genericSpecs()->size())};
}

} // namespace facebook::rebalancer::materializer
