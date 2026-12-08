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

#include "algopt/rebalancer/solver/expressions/Power.h"

#include "algopt/lp/generic/Operators.h"
#include "algopt/rebalancer/solver/expressions/LpEvaluator.h"
#include "algopt/rebalancer/solver/expressions/PropertiesHelper.h"
#include "algopt/rebalancer/solver/expressions/Transform.h"

#include <fmt/format.h>

#include <cmath>
#include <stdexcept>

namespace {
constexpr std::string_view type = "Power";
}

namespace facebook::rebalancer {

Power::Power(std::shared_ptr<Expression> expr, double exponent)
    : Transform(std::move(expr)) {
  exponent_ = exponent;
  setInitialValue(perform_transform(getOnlyChildRawPtr()->getInitialValue()));
}

const std::string_view& Power::getType() const {
  return type;
}

double Power::perform_transform(double val) const {
  return pow(val, exponent_);
}

bool Power::inner_is_integer(Context& /* not used */) {
  return false;
}

void Power::lpIntent(const LpEvaluator& evaluator, bool minimizing) {
  evaluator.computeLpIntent(getOnlyChild(), minimizing);
}

algopt::lp::Expression Power::lp(
    const LpEvaluator& evaluator,
    bool minimizing,
    const interface::OptimalSolverSpec& configs) {
  if (minimizing && evaluator.supportsNativeQuadratic() && exponent_ == 2) {
    auto* child = getOnlyChildRawPtr();
    const auto [childLb, childUb] = evaluator.lowerAndUpperBounds(child);
    // Only use native quadratic when the child is provably non-negative.
    // When childLb < 0 the fallback uses max(0, child)^2 (via tempVar with
    // implicit lb=0), which differs from the native child^2.
    if (childLb >= 0) {
      auto& childLp = evaluator.lp(child, minimizing, configs);
      return childLp * childLp;
    }
  }
  if (minimizing && exponent_ == 2) {
    // If the intent is to minimize and the exponent is 2, we represent it
    // natively in LP by using quadratic expressions.
    auto& childLp = evaluator.lp(getOnlyChildRawPtr(), minimizing, configs);
    auto tempVar = lp_cont_var(evaluator, "quad_temp");
    REBALANCER_NEWCTR(childLp <= tempVar);
    return tempVar * tempVar;
  }

  // Otherwise, we approximate it with a piecewise linear function over the
  // child's bounds, which must stay where pow is finite.
  const auto [childLb, childUb] =
      evaluator.lowerAndUpperBounds(getOnlyChildRawPtr());
  if (std::trunc(exponent_) != exponent_ && childLb < 0) {
    throw std::invalid_argument(
        fmt::format(
            "Power with non-integer exponent {} needs a nonnegative base, but the "
            "base's lower bound is {}",
            exponent_,
            childLb));
  }
  if (exponent_ < 0 && childLb <= 0 && childUb >= 0) {
    throw std::invalid_argument(
        fmt::format(
            "Power with negative exponent {} needs a base that excludes 0, but the "
            "base's bounds are [{}, {}]",
            exponent_,
            childLb,
            childUb));
  }
  return approximate_function(evaluator, minimizing, configs, [this](double x) {
    return pow(x, exponent_);
  });
}

ExpressionProperties Power::getProperties() const {
  ExpressionProperties properties;
  properties.properties()->emplace(
      "exponent", PropertiesHelper::makeDoubleValue(exponent_));
  return properties;
}

} // namespace facebook::rebalancer
