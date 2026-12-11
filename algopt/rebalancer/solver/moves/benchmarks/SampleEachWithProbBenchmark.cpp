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

#include "algopt/rebalancer/solver/moves/MoveHelper.h"

#include <folly/Benchmark.h>
#include <folly/container/irange.h>
#include <folly/init/Init.h>
#include <folly/Random.h>

#include <numeric>
#include <vector>

DEFINE_int32(num_items, 10'000, "Number of items to sample from.");

namespace facebook::rebalancer {
namespace {

std::vector<int> makeItems() {
  std::vector<int> items(FLAGS_num_items);
  std::iota(items.begin(), items.end(), 0);
  return items;
}

int sampleSizeFor(const double prob) {
  return static_cast<int>(prob * FLAGS_num_items);
}

void runSampleEachWithProb(const size_t n, const double prob) {
  folly::BenchmarkSuspender suspend;
  const auto items = makeItems();
  folly::Random::DefaultGenerator rng(1);
  suspend.dismiss();
  for ([[maybe_unused]] const auto _ : folly::irange(n)) {
    folly::doNotOptimizeAway(MoveHelper::sampleEachWithProb(items, prob, rng));
  }
}

void runSampleWithProbForEach(const size_t n, const double prob) {
  folly::BenchmarkSuspender suspend;
  const auto items = makeItems();
  const auto sampleSize = sampleSizeFor(prob);
  folly::Random::DefaultGenerator rng(1);
  suspend.dismiss();
  for ([[maybe_unused]] const auto _ : folly::irange(n)) {
    std::vector<int> sampledItems;
    for (const auto item : items) {
      if (MoveHelper::sampleWithProb(sampleSize, FLAGS_num_items, rng)) {
        sampledItems.push_back(item);
      }
    }
    folly::doNotOptimizeAway(sampledItems);
  }
}

} // namespace

#define SAMPLE_BENCHMARKS(NAME, PROB)                \
  BENCHMARK(SampleWithProbForEach_##NAME, n) {       \
    runSampleWithProbForEach(n, PROB);               \
  }                                                  \
  BENCHMARK_RELATIVE(SampleEachWithProb_##NAME, n) { \
    runSampleEachWithProb(n, PROB);                  \
  }                                                  \
  BENCHMARK_DRAW_LINE();

SAMPLE_BENCHMARKS(Prob0_001, 0.001)
SAMPLE_BENCHMARKS(Prob0_005, 0.005)
SAMPLE_BENCHMARKS(Prob0_01, 0.01)
SAMPLE_BENCHMARKS(Prob0_02, 0.02)
SAMPLE_BENCHMARKS(Prob0_05, 0.05)
SAMPLE_BENCHMARKS(Prob0_1, 0.1)
SAMPLE_BENCHMARKS(Prob0_3, 0.3)
SAMPLE_BENCHMARKS(Prob0_5, 0.5)
SAMPLE_BENCHMARKS(Prob0_9, 0.9)

} // namespace facebook::rebalancer

int main(int argc, char** argv) {
  const folly::Init init(&argc, &argv);
  folly::runBenchmarks();
  return 0;
}
