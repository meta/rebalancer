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

#include "algopt/lp/factory/ProblemFactory.h"
#include "algopt/lp/generic/Expression.h"
#include "algopt/lp/generic/Operators.h"
#include "algopt/lp/generic/Problem.h"

#include <gtest/gtest.h>

#include <limits>
#include <stdexcept>

namespace facebook::algopt::lp::tests {

constexpr double kNan = std::numeric_limits<double>::quiet_NaN();
constexpr double kInf = std::numeric_limits<double>::infinity();

TEST(NonFiniteValuesTest, RejectsNanAndInfiniteCoefficients) {
  auto problem = ProblemFactory::makeHiGHSProblem();
  auto x = problem.makeVar("x");

  EXPECT_THROW(kNan * x, std::invalid_argument);
  EXPECT_THROW(x * kInf, std::invalid_argument);
  EXPECT_THROW((x + 1.0) * kNan, std::invalid_argument);
  EXPECT_THROW((x + 1.0) * -kInf, std::invalid_argument);
  EXPECT_THROW(
      problem.addNativePwlConstraint(x, {{0, 0}, {1, kNan}}),
      std::invalid_argument);
}

TEST(NonFiniteValuesTest, RejectsNanConstantsAndBounds) {
  auto problem = ProblemFactory::makeHiGHSProblem();
  auto x = problem.makeVar("x");

  EXPECT_THROW(Expression{kNan}, std::invalid_argument);
  EXPECT_THROW(x + kNan, std::invalid_argument);
  EXPECT_THROW(problem.newConstraint(x <= kNan), std::invalid_argument);
  EXPECT_THROW(x.setLB(kNan), std::invalid_argument);
  EXPECT_THROW(x.setUB(kNan), std::invalid_argument);
}

TEST(NonFiniteValuesTest, RejectsNanProducedByInfiniteConstants) {
  auto problem = ProblemFactory::makeHiGHSProblem();
  auto x = problem.makeVar("x");

  auto infConstant = Expression{kInf};
  EXPECT_THROW(infConstant.multiply(0.0), std::invalid_argument);
  auto infPlus = Expression{kInf};
  EXPECT_THROW(infPlus.add(-kInf), std::invalid_argument);
  EXPECT_THROW(Expression{kInf} * Expression(x), std::invalid_argument);
}

TEST(NonFiniteValuesTest, AcceptsInfiniteConstantsAndBounds) {
  auto problem = ProblemFactory::makeHiGHSProblem();
  auto x = problem.makeVar("x");

  EXPECT_NO_THROW(x.setLB(-kInf));
  EXPECT_NO_THROW(x.setUB(kInf));
  EXPECT_NO_THROW(problem.newConstraint(x <= kInf));
}

} // namespace facebook::algopt::lp::tests
