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

#include "algopt/rebalancer/solver/expressions/Operators.h"
#include "algopt/rebalancer/solver/expressions/Power.h"
#include "algopt/rebalancer/solver/expressions/tests/ExpressionTestsBase.h"
#include "algopt/rebalancer/solver/expressions/tests/ExpressionUtils.h"

#include <gtest/gtest.h>

#include <cmath>

namespace facebook::rebalancer::packer::tests {

class PowerTest : public ExpressionTestsBase {};

TEST_F(PowerTest, InitialValue) {
  setInitialAssignment(
      entities::Map<std::string, std::vector<std::string>>{
          {"container0", {"object0"}}});
  buildUniverse();
  const auto& universe = getUniverse();
  const Assignment assignment(universe.getContainers().getInitialAssignment());

  auto v = variable(object(0), container(0), universe, assignment);
  // v=1, 2*v + 1 = 3, 3^3 = 27.
  EXPECT_DOUBLE_EQ(27.0, power(2.0 * v + 1.0, 3)->getInitialValue());
  // v=1, 0.5*v = 0.5, 0.5^-2 = 4.
  EXPECT_DOUBLE_EQ(4.0, power(0.5 * v, -2)->getInitialValue());
}

TEST_F(PowerTest, CubedBoundsTests) {
  setInitialAssignment(
      entities::Map<std::string, std::vector<std::string>>{
          {"container0", {"object0", "object1"}}});
  buildUniverse();
  const auto& universe = getUniverse();
  auto vector = makeObjectVector({{object(0), 1}, {object(1), 4}}, universe);
  Power power(vector, 3);
  EXPECT_EQ(125, upper_bound(power));
  EXPECT_EQ(0, lower_bound(power));
}

TEST_F(PowerTest, NegativeCubedBoundsTests) {
  setInitialAssignment(
      entities::Map<std::string, std::vector<std::string>>{
          {"container0", {"object0", "object1"}}});
  buildUniverse();
  const auto& universe = getUniverse();
  auto vector = makeObjectVector({{object(0), -1}, {object(1), -4}}, universe);
  Power power(vector, 3);
  EXPECT_EQ(0, upper_bound(power));
  EXPECT_EQ(-125, lower_bound(power));
}

TEST_F(PowerTest, NegativePowerBoundsTests) {
  setInitialAssignment(
      entities::Map<std::string, std::vector<std::string>>{
          {"container0", {"object0", "object1"}}});
  buildUniverse();
  const auto& universe = getUniverse();
  auto vector = makeObjectVector({{object(0), .25}, {object(1), -5}}, universe);
  Power power(vector, -2);
  EXPECT_EQ(pow(.25, -2), 16);
  EXPECT_EQ(16, upper_bound(power));
  EXPECT_EQ(.04, lower_bound(power));
}

TEST_F(PowerTest, LpRejectsNegativeBaseForNonIntegerExponent) {
  setInitialAssignment(
      entities::Map<std::string, std::vector<std::string>>{
          {"container0", {"object0"}}});
  buildUniverse();
  const auto& universe = getUniverse();
  const Assignment assignment(universe.getContainers().getInitialAssignment());

  // v in {0, 1}, so 2*v - 1 has bounds [-1, 1] and pow(-1, 0.5) is NaN.
  auto v = variable(object(0), container(0), universe, assignment);
  const LpAssertOptions lpAssertOptions = {
      .exceptionForLpExpr =
          "Power with non-integer exponent 0.5 needs a nonnegative base, but "
          "the base's lower bound is -1"};
  EXPECT_DOUBLE_EQ(
      1.0, apply(power(2.0 * v - 1.0, 0.5), assignment, lpAssertOptions));
}

TEST_F(PowerTest, LpRejectsZeroBaseForNegativeExponent) {
  setInitialAssignment(
      entities::Map<std::string, std::vector<std::string>>{
          {"container0", {"object0"}}});
  buildUniverse();
  const auto& universe = getUniverse();
  const Assignment assignment(universe.getContainers().getInitialAssignment());

  // v in {0, 1}, and pow(0, -1) is infinite.
  auto v = variable(object(0), container(0), universe, assignment);
  const LpAssertOptions lpAssertOptions = {
      .exceptionForLpExpr =
          "Power with negative exponent -1 needs a base that excludes 0, but "
          "the base's bounds are [0, 1]"};
  EXPECT_DOUBLE_EQ(1.0, apply(power(v, -1), assignment, lpAssertOptions));
}

} // namespace facebook::rebalancer::packer::tests
