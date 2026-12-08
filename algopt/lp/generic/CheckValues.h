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

#include <fmt/format.h>

#include <cmath>
#include <stdexcept>
#include <string_view>

namespace facebook::algopt::lp {

// Solvers silently drop or misuse NaN model data and return a solution for a
// different model, so reject it where it enters.
inline void checkNotNan(double value, std::string_view what) {
  if (std::isnan(value)) [[unlikely]] {
    throw std::invalid_argument(fmt::format("algopt::lp: {} is NaN", what));
  }
}

inline void checkFinite(double value, std::string_view what) {
  if (!std::isfinite(value)) [[unlikely]] {
    throw std::invalid_argument(
        fmt::format("algopt::lp: {} is not finite: {}", what, value));
  }
}

} // namespace facebook::algopt::lp
