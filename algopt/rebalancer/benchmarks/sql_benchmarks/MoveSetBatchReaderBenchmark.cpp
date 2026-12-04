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

#include "algopt/rebalancer/entities/Containers.h"
#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/entities/Map.h"
#include "algopt/rebalancer/entities/tests/UniverseBuilderTestUtils.h"
#include "algopt/rebalancer/entities/Universe.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/sql/MoveSetBatchReader.h"
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"
#include "algopt/rebalancer/solver/sql/SqlDatabaseFactory.h"
#include "algopt/rebalancer/solver/utils/Assignment.h"

#include <fmt/format.h>
#include <folly/Benchmark.h>
#include <folly/container/irange.h>
#include <folly/coro/BlockingWait.h>
#include <folly/init/Init.h>

#include <cstddef>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace facebook::rebalancer::benchmarks {

namespace {

using Members = entities::Map<std::string, std::vector<std::string>>;

constexpr int kTasks = 1'000'000;
constexpr int kHosts = 100'000;
constexpr int kHostsPerRack = 10;
constexpr int kTasksPerHost = kTasks / kHosts;

// One batch per task of the hot host, which tries the task on each other host
// of its rack.
constexpr std::string_view kSameRackQuery =
    "SELECT t.task, h.host, NULL, t.task "
    "FROM assignment t JOIN hosts h ON h.rack = t.rack AND h.host != t.host "
    "WHERE t.host = :hot_host "
    "ORDER BY t.task";

// Task t<i> is on host h<i % kHosts>, and host h<j> is in rack
// r<j / kHostsPerRack>.
std::shared_ptr<const entities::Universe> buildUniverse() {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  Members hosts;
  for (const auto i : folly::irange(kTasks)) {
    hosts[fmt::format("h{}", i % kHosts)].push_back(fmt::format("t{}", i));
  }
  builder.setInitialAssignment(hosts);
  Members racks;
  for (const auto j : folly::irange(kHosts)) {
    racks[fmt::format("r{}", j / kHostsPerRack)].push_back(
        fmt::format("h{}", j));
  }
  folly::coro::blockingWait(builder.addScope("rack", racks));
  return builder.buildUniverse();
}

constexpr int kSledHosts = 1'000;
constexpr int kSleds = kTasks / 2;

// Moves each task of the hot host next to its sled mate, which is on another
// host.
constexpr std::string_view kSledMateQuery =
    "SELECT a.task, b.host "
    "FROM assignment a JOIN assignment b ON b.sled = a.sled AND b.task != a.task "
    "WHERE a.host = :hot_host AND b.host != a.host";

// Task t<i> is on host h<i / (kTasks / kSledHosts)>, and sled s<k> holds t<k>
// and t<k + kSleds>, which are on different hosts.
std::shared_ptr<const entities::Universe> buildSledUniverse() {
  entities::tests::UniverseBuilderTestUtils builder("task", "host");
  Members hosts;
  for (const auto i : folly::irange(kTasks)) {
    hosts[fmt::format("h{}", i / (kTasks / kSledHosts))].push_back(
        fmt::format("t{}", i));
  }
  builder.setInitialAssignment(hosts);
  Members sleds;
  for (const auto k : folly::irange(kSleds)) {
    sleds[fmt::format("s{}", k)] = {
        fmt::format("t{}", k), fmt::format("t{}", k + kSleds)};
  }
  folly::coro::blockingWait(builder.addPartition("sled", sleds));
  return builder.buildUniverse();
}

// The number of moves in each batch that `reader` reads.
std::vector<std::size_t> readBatches(MoveSetBatchReader& reader) {
  std::vector<std::size_t> moves;
  for (auto batch = reader.nextBatch(); !batch.empty();
       batch = reader.nextBatch()) {
    auto& count = moves.emplace_back(0);
    for (const auto& moveSet : batch) {
      count += moveSet.size();
    }
  }
  return moves;
}

} // namespace

} // namespace facebook::rebalancer::benchmarks

int main(int argc, char** argv) {
  using namespace facebook::rebalancer;
  using namespace facebook::rebalancer::benchmarks;
  const folly::Init init(&argc, &argv);

  const auto universe = buildUniverse();
  const Assignment assignment(universe->getContainers().getInitialAssignment());
  const auto getContainer = [&assignment](entities::ObjectId object) {
    return assignment.getContainer(object);
  };
  const auto database = makeSqlDatabase(universe.get(), getContainer);
  auto query = database->prepare(kSameRackQuery);
  database->buildIndexes();

  // Each of the hot host's tasks gets a batch of one move per other host of its
  // rack.
  query.setParameter(":hot_host", "h0");
  MoveSetBatchReader checkReader(query, *universe, getContainer);
  if (readBatches(checkReader) !=
      std::vector<std::size_t>(kTasksPerHost, kHostsPerRack - 1)) {
    throw std::logic_error("The query didn't return the expected batches");
  }

  folly::addBenchmark(__FILE__, "SameRackMoves", [&](unsigned iterations) {
    for ([[maybe_unused]] const auto i : folly::irange(iterations)) {
      query.setParameter(":hot_host", "h0");
      MoveSetBatchReader reader(query, *universe, getContainer);
      folly::doNotOptimizeAway(readBatches(reader));
    }
    return iterations;
  });

  const auto sledUniverse = buildSledUniverse();
  const Assignment sledAssignment(
      sledUniverse->getContainers().getInitialAssignment());
  const auto getSledContainer = [&sledAssignment](entities::ObjectId object) {
    return sledAssignment.getContainer(object);
  };
  const auto sledDatabase =
      makeSqlDatabase(sledUniverse.get(), getSledContainer);
  auto sledQuery = sledDatabase->prepare(kSledMateQuery);
  sledDatabase->buildIndexes();

  // One batch, with one move per task of the hot host.
  sledQuery.setParameter(":hot_host", "h0");
  MoveSetBatchReader checkSledReader(
      sledQuery, *sledUniverse, getSledContainer);
  if (readBatches(checkSledReader) !=
      std::vector<std::size_t>{kTasks / kSledHosts}) {
    throw std::logic_error("The sled query didn't return the expected batch");
  }

  folly::addBenchmark(__FILE__, "SledMateMoves", [&](unsigned iterations) {
    for ([[maybe_unused]] const auto i : folly::irange(iterations)) {
      sledQuery.setParameter(":hot_host", "h0");
      MoveSetBatchReader reader(sledQuery, *sledUniverse, getSledContainer);
      folly::doNotOptimizeAway(readBatches(reader));
    }
    return iterations;
  });
  folly::runBenchmarks();
  return 0;
}
