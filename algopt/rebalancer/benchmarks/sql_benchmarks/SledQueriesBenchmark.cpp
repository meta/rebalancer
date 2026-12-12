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

// SQL move type queries that were too slow to use in the VCP solver and the
// Fleet Splitter, run on a region shaped like VCP's problem in ATN. The tables
// have the columns of VCP's, so queries carry over both ways.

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
#include <folly/container/F14Map.h>
#include <folly/container/irange.h>
#include <folly/coro/BlockingWait.h>
#include <folly/init/Init.h>
#include <folly/portability/GFlags.h>

#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

DEFINE_bool(
    print_plans,
    false,
    "Print the plan of each query, as EXPLAIN QUERY PLAN shows it, instead of "
    "running the benchmarks. In a virtual table's plan, INDEX 0 reads every "
    "row, and other indexes look rows up by value.");

namespace facebook::rebalancer::benchmarks {

namespace {

using Members = entities::Map<std::string, std::vector<std::string>>;
using GetContainer = std::function<entities::ContainerId(entities::ObjectId)>;

// ATN's VCP problem has 331k server parts on 83k servers, and 991 containers.
// Servers come in sleds of two. On a partial sled, VCP holds one server and
// RAS the other, so the sled has one server here.
constexpr int kWholeSleds = 40'000;
constexpr int kPartialSleds = 4'000;
constexpr int kServers = 2 * kWholeSleds + kPartialSleds;
constexpr int kPartsPerServer = 4;
constexpr int kLssts = 10;
// Besides "vmvm", the only reservation in a fence that requires full sleds,
// and "unassigned".
constexpr int kReservations = 989;
constexpr int kFrozenReservations = 5;

constexpr std::string_view kHotParameter = ":hot_reservation_demand";
constexpr std::size_t kAllBatches = std::numeric_limits<std::size_t>::max();

// FIX_PARTIAL_SLEDS's first SQL swaps: 170 s in ATN, about 90 ms per call,
// against 19 s for RAS's swaps. Each call returned one batch per part of the
// hot container on a partial sled, and the first batch improved. To find empty
// servers, it reads every free part on whole sleds of the LSST, and the parts
// of each one's server.
constexpr std::string_view kPartialSledSwapsQuery = R"(
WITH
  hot AS (
    SELECT full_sled_fence AS fence FROM reservation_demands
    WHERE reservation_demand = :hot_reservation_demand),
  violator AS (
    SELECT server_part, lsst
    FROM assignment
    WHERE reservation_demand = :hot_reservation_demand
      AND sled_wholeness = 'partial_sled'
      AND full_sled_fence != 'other_containers'),
  free AS (
    SELECT MIN(f.server_part) AS server_part, f.lsst, f.server, f.sled
    FROM assignment f
    WHERE f.reservation_demand = 'unassigned'
      AND f.sled_wholeness = 'whole_sled'
      AND f.lsst IN (SELECT lsst FROM violator)
      AND NOT EXISTS (
        SELECT 1 FROM assignment o
        WHERE o.server = f.server AND o.reservation_demand != 'unassigned')
    GROUP BY f.server),
  candidate AS (
    SELECT fr.server_part, fr.lsst
    FROM free fr, hot h
    ORDER BY
      (SELECT COUNT(*) FROM assignment m
       WHERE m.sled = fr.sled AND m.reservation_demand != 'unassigned'
         AND m.full_sled_fence IS NOT h.fence),
      NOT EXISTS (
        SELECT 1 FROM assignment m
        WHERE m.sled = fr.sled AND m.full_sled_fence = h.fence)
    LIMIT 10)
SELECT
  CASE side WHEN 0 THEN v.server_part ELSE c.server_part END,
  CASE side WHEN 0 THEN 'unassigned' ELSE :hot_reservation_demand END,
  c.server_part,
  v.server_part
FROM violator v
CROSS JOIN candidate c
CROSS JOIN (SELECT 0 AS side UNION ALL SELECT 1)
WHERE c.lsst = v.lsst
)";

// The Fleet Splitter's KEEP_SLEDS_WHOLE SQL swaps: idle parts of the hot
// container on sleds with free parts swap with free parts of other such sleds,
// 20 per batch, for 50 batches. With {join} = JOIN, SQLite looks the free
// parts up by container alone rather than by container and sled: every lookup
// reports the same cost, and the former depends on no other table. So each
// part of the hot container reads every free part. In CLN, where RAS's 826k
// servers are the free ones, its stage ran for over 40 minutes; CROSS JOIN
// brought calls to 0.1 s.
constexpr std::string_view kSledMateSwapsQuery = R"(
WITH
  part_held AS (
    SELECT a.server_part AS vcp_part, m.server_part AS ras_part, a.sled AS sled
    FROM assignment a
    {join} assignment m
      ON m.sled = a.sled AND m.reservation_demand = 'unassigned'
    WHERE a.reservation_demand = :hot_reservation_demand
      AND :hot_reservation_demand != 'unassigned'
      AND a.sled IS NOT NULL
    LIMIT -1),
  movable AS (
    SELECT p.vcp_part, p.ras_part, p.sled,
      ov.allocation_stability = 0 AS vcp_ok,
      orr.allocation_stability = 0 AS ras_ok
    FROM part_held p
    {join} server_parts ov ON ov.server_part = p.vcp_part
    {join} server_parts orr ON orr.server_part = p.ras_part
    LIMIT -1),
  leaving AS (
    SELECT v, sled, ROW_NUMBER() OVER (ORDER BY v) - 1 AS i
    FROM (
      SELECT DISTINCT vcp_part AS v, sled FROM movable WHERE vcp_ok LIMIT 50)),
  joining AS (
    SELECT r, sled, ROW_NUMBER() OVER (ORDER BY r) - 1 AS j,
      COUNT(*) OVER () AS n
    FROM (
      SELECT DISTINCT ras_part AS r, sled FROM movable WHERE ras_ok LIMIT -1)),
  pairs AS (
    SELECT l.v, jj.r
    FROM leaving l
    {join} joining jj
    WHERE jj.sled != l.sled
      AND ((jj.j - l.i * 20) % jj.n + jj.n) % jj.n < 20)
SELECT v, 'unassigned', v || ' ' || r, v FROM pairs
UNION ALL
SELECT r, :hot_reservation_demand, v || ' ' || r, v FROM pairs
ORDER BY 4, 3
)";

// FIX_SHARED_SLEDS's SQL swaps: each server of the hot container on a sled it
// shares with other reservations swaps with an empty server on a sled only its
// fence uses. In ATN, its stage made 959 calls at about 0.15 s each for no
// swaps, most for hot containers in no fence: those find no `hot` parts, yet
// SQLite reads every row of the assignment table for `candidate`.
constexpr std::string_view kSharedSledSwapsQuery = R"(
WITH
  fence AS (
    SELECT full_sled_fence AS id
    FROM reservation_demands
    WHERE reservation_demand = :hot_reservation_demand
      AND full_sled_fence != 'other_containers'),
  hot AS (
    SELECT server_part, server, lsst, sled
    FROM assignment
    WHERE EXISTS (SELECT 1 FROM fence)
      AND reservation_demand = :hot_reservation_demand
      AND sled_wholeness = 'whole_sled'
    LIMIT -1),
  hot_sled AS (
    SELECT DISTINCT h.sled,
      EXISTS (
        SELECT 1 FROM assignment o
        WHERE o.sled = h.sled
          AND o.reservation_demand != 'unassigned'
          AND o.full_sled_fence IS NOT (SELECT id FROM fence)) AS shared
    FROM hot h
    LIMIT -1),
  violator AS (
    SELECT h.server_part, h.server, h.lsst,
      ROW_NUMBER() OVER (PARTITION BY h.server ORDER BY h.server_part) AS n
    FROM hot h JOIN hot_sled s ON s.sled = h.sled AND s.shared
    LIMIT -1),
  violator_server AS (
    SELECT DISTINCT server, lsst FROM violator LIMIT -1),
  candidate AS (
    SELECT a.server, MIN(a.lsst) AS lsst
    FROM hot_sled s JOIN assignment a ON a.sled = s.sled
    WHERE NOT s.shared
    GROUP BY a.server
    HAVING SUM(a.reservation_demand != 'unassigned') = 0
      AND MIN(a.lsst) = (SELECT lsst FROM violator_server LIMIT 1)
    LIMIT 50),
  candidate_part AS (
    SELECT a.server_part, a.server,
      ROW_NUMBER() OVER (PARTITION BY a.server ORDER BY a.server_part) AS n
    FROM candidate c JOIN assignment a ON a.server = c.server
    LIMIT -1)
SELECT
  CASE side WHEN 0 THEN v.server_part ELSE p.server_part END,
  CASE side WHEN 0 THEN 'unassigned' ELSE :hot_reservation_demand END,
  c.server,
  vs.server
FROM violator_server vs
CROSS JOIN candidate c
CROSS JOIN violator v
CROSS JOIN candidate_part p
CROSS JOIN (SELECT 0 AS side UNION ALL SELECT 1)
WHERE c.lsst = vs.lsst
  AND v.server = vs.server
  AND p.server = c.server
  AND p.n = v.n
)";

// FREE_WHOLE_SLEDS's SQL swaps: about 1 s per call in ATN, most of it reading
// the assignment table, so a 60 s stage made about 60 calls.
// Each call takes the 50 whole sleds of the hot container with the fewest
// parts of other reservations, and moves each of those parts to a free part
// of a server its reservation already uses, or else of an empty server on a
// partial sled.
constexpr std::string_view kFreeWholeSledsQuery = R"(
WITH
  hot_sled AS (
    SELECT DISTINCT sled FROM assignment
    WHERE reservation_demand = :hot_reservation_demand
      AND sled_wholeness = 'whole_sled'
    LIMIT -1),
  sled_count AS (
    SELECT h.sled,
      SUM(a.full_sled_fence = 'other_containers') AS others,
      SUM(a.full_sled_fence != 'other_containers') AS fence_parts,
      SUM(a.freeze_reservation_container IS NOT NULL
          OR a.temp_pcl_unusable IS NOT NULL) AS stuck
    FROM hot_sled h JOIN assignment a ON a.sled = h.sled
    GROUP BY h.sled
    LIMIT -1),
  target AS (
    SELECT sled, others,
      ROW_NUMBER() OVER (ORDER BY others, sled) AS rk
    FROM sled_count
    WHERE others > 0 AND stuck = 0
    ORDER BY others, sled
    LIMIT 50),
  v AS (
    SELECT a.server_part, a.reservation_demand, a.lsst, t.sled, t.rk,
      ROW_NUMBER() OVER (
        PARTITION BY a.reservation_demand ORDER BY t.rk, a.server_part) AS rn
    FROM target t JOIN assignment a ON a.sled = t.sled
    WHERE a.full_sled_fence = 'other_containers'
    LIMIT -1),
  v_server AS (
    SELECT DISTINCT a.reservation_demand, a.server
    FROM (SELECT DISTINCT reservation_demand FROM v) r
    JOIN assignment a ON a.reservation_demand = r.reservation_demand
    WHERE a.sled NOT IN (SELECT sled FROM target)
    LIMIT -1),
  d1_free AS (
    SELECT f.server_part, MIN(s.reservation_demand) AS reservation_demand,
      MIN(f.sled_wholeness) AS wholeness, MIN(f.server) AS server
    FROM v_server s JOIN assignment f ON f.server = s.server
    WHERE f.reservation_demand = 'unassigned'
      AND f.temp_pcl_unusable IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM assignment o
        WHERE o.sled = f.sled AND o.full_sled_fence != 'other_containers')
    GROUP BY f.server_part
    LIMIT -1),
  d1 AS (
    SELECT reservation_demand, server_part,
      ROW_NUMBER() OVER (
        PARTITION BY reservation_demand
        ORDER BY wholeness = 'whole_sled', server, server_part) AS rn
    FROM d1_free
    LIMIT -1),
  m1 AS (
    SELECT v.server_part, v.reservation_demand, v.sled, v.rk,
      d1.server_part AS dst
    FROM v JOIN d1
      ON d1.reservation_demand = v.reservation_demand AND d1.rn = v.rn
    LIMIT -1),
  v2 AS (
    SELECT v.*, ROW_NUMBER() OVER (
        PARTITION BY v.lsst ORDER BY v.rk, v.server_part) AS n2
    FROM v
    WHERE v.server_part NOT IN (SELECT server_part FROM m1)
    LIMIT -1),
  d2_raw AS (
    SELECT f.server_part, f.lsst, f.server
    FROM assignment f
    WHERE EXISTS (SELECT 1 FROM v2)
      AND f.reservation_demand = 'unassigned'
      AND f.sled_wholeness = 'partial_sled'
      AND f.temp_pcl_unusable IS NULL
      AND f.lsst IN (SELECT lsst FROM v2)
      AND NOT EXISTS (
        SELECT 1 FROM assignment o
        WHERE o.server = f.server AND o.reservation_demand != 'unassigned')
    LIMIT (SELECT COUNT(*) FROM v2)),
  d2 AS (
    SELECT server_part, lsst, ROW_NUMBER() OVER (
        PARTITION BY lsst ORDER BY server, server_part) AS n2
    FROM d2_raw
    LIMIT -1),
  m AS (
    SELECT * FROM m1
    UNION ALL
    SELECT v2.server_part, v2.reservation_demand, v2.sled, v2.rk,
      d2.server_part
    FROM v2 JOIN d2 ON d2.lsst = v2.lsst AND d2.n2 = v2.n2),
  done AS (
    SELECT m.sled FROM m JOIN target t ON t.sled = m.sled
    GROUP BY m.sled HAVING COUNT(*) = MAX(t.others)
    LIMIT -1)
SELECT object, destination, rk, rk FROM (
  SELECT m.server_part AS object, 'unassigned' AS destination, m.rk
  FROM m WHERE m.sled IN (SELECT sled FROM done)
  UNION ALL
  SELECT m.dst, m.reservation_demand, m.rk
  FROM m WHERE m.sled IN (SELECT sled FROM done))
ORDER BY rk
)";

// Reads one column of every row of the assignment table: a partition of
// objects, and a scope of their containers.
constexpr std::string_view kScanSledsQuery =
    "SELECT COUNT(*) FROM assignment WHERE sled IS NOT NULL";
constexpr std::string_view kScanFencesQuery =
    "SELECT COUNT(*) FROM assignment WHERE full_sled_fence IS NOT NULL";

// Spreads consecutive numbers over all 32 bits (lowbias32, by Chris Wellons).
constexpr std::uint32_t mix(std::uint32_t x) {
  x ^= x >> 16;
  x *= 0x7feb352dU;
  x ^= x >> 15;
  x *= 0x846ca68bU;
  x ^= x >> 16;
  return x;
}

// An independent pseudo-random number per server, or per part, and purpose.
std::uint32_t draw(int entity, int purpose) {
  return mix(
      static_cast<std::uint32_t>(entity) * 8 +
      static_cast<std::uint32_t>(purpose));
}

int getSled(int server) {
  return server < 2 * kWholeSleds ? server / 2 : server - kWholeSleds;
}

bool isWholeSled(int sled) {
  return sled < kWholeSleds;
}

// Half the sleds are of LSST 0, as BGM in ATN.
int getLsst(int sled) {
  return sled % 2 == 0 ? 0 : 1 + sled / 2 % (kLssts - 1);
}

// VMVM holds one part on a tenth of the servers on whole sleds of LSST 0, and
// on half of those on partial sleds of LSST 0, which FIX_PARTIAL_SLEDS swaps.
// Its servers' other parts are free.
bool hostsVmvm(int server) {
  const int sled = getSled(server);
  if (getLsst(sled) != 0) {
    return false;
  }
  return draw(server, 0) % (isWholeSled(sled) ? 10 : 2) == 0;
}

// Other servers hold 0 to 4 parts of other reservations: 5% are empty, and
// half are full.
int getUsedParts(int server) {
  constexpr std::array<int, 20> kUsedParts = {0, 1, 2, 2, 3, 3, 3, 3, 3, 3,
                                              4, 4, 4, 4, 4, 4, 4, 4, 4, 4};
  return kUsedParts[draw(server, 1) % kUsedParts.size()];
}

std::string getReservation(int server, int part) {
  if (hostsVmvm(server)) {
    return part == 0 ? "vmvm" : "unassigned";
  }
  if (part >= getUsedParts(server)) {
    return "unassigned";
  }
  return fmt::format(
      "r{}", draw(server * kPartsPerServer + part, 2) % kReservations);
}

// Servers whose planned capacity loss has completed: no move may touch them.
bool isPclUnusable(int server) {
  return draw(server, 3) % 200 == 0;
}

struct Region {
  std::shared_ptr<const entities::Universe> universe;
  // Parts of reservations, rather than of "unassigned".
  std::size_t reservationParts = 0;
  std::size_t vmvmPartsOnPartialSleds = 0;
  std::size_t emptyServersOnWholeSledsOfLsst0 = 0;
};

Region buildRegion() {
  Region region;
  Members reservations;
  Members servers;
  Members sleds;
  Members lssts;
  Members wholeness;
  Members pclUnusable;
  entities::Map<std::string, double> allocationStability;
  for (const auto server : folly::irange(kServers)) {
    const int sled = getSled(server);
    const bool whole = isWholeSled(sled);
    bool empty = true;
    for (const auto part : folly::irange(kPartsPerServer)) {
      auto name = fmt::format("p{}", server * kPartsPerServer + part);
      auto reservation = getReservation(server, part);
      if (reservation != "unassigned") {
        empty = false;
        ++region.reservationParts;
        if (reservation == "vmvm" && !whole) {
          ++region.vmvmPartsOnPartialSleds;
        }
        // Half the parts of reservations are in use.
        allocationStability[name] =
            static_cast<double>(draw(server * kPartsPerServer + part, 4) % 2);
      }
      servers[fmt::format("h{}", server)].push_back(name);
      sleds[fmt::format("s{}", sled)].push_back(name);
      lssts[fmt::format("l{}", getLsst(sled))].push_back(name);
      wholeness[whole ? "whole_sled" : "partial_sled"].push_back(name);
      if (isPclUnusable(server)) {
        pclUnusable["pcl"].push_back(name);
      }
      reservations[reservation].push_back(std::move(name));
    }
    if (empty && whole && getLsst(sled) == 0) {
      ++region.emptyServersOnWholeSledsOfLsst0;
    }
  }

  Members fences{{"vmvm_fence", {"vmvm"}}};
  Members frozen;
  for (const auto i : folly::irange(kReservations)) {
    auto name = fmt::format("r{}", i);
    if (i < kFrozenReservations) {
      frozen[name] = {name};
    }
    fences["other_containers"].push_back(std::move(name));
  }

  entities::tests::UniverseBuilderTestUtils builder(
      "server_part", "reservation_demand");
  builder.setInitialAssignment(reservations);
  folly::coro::blockingWait(builder.addPartition("server", servers));
  folly::coro::blockingWait(builder.addPartition("sled", sleds));
  folly::coro::blockingWait(builder.addPartition("lsst", lssts));
  folly::coro::blockingWait(builder.addPartition("sled_wholeness", wholeness));
  folly::coro::blockingWait(
      builder.addPartition("temp_pcl_unusable", pclUnusable));
  folly::coro::blockingWait(builder.addScope("full_sled_fence", fences));
  folly::coro::blockingWait(
      builder.addScope("freeze_reservation_container", frozen));
  folly::coro::blockingWait(builder.addObjectDimension(
      "allocation_stability", allocationStability, 0));
  region.universe = builder.buildUniverse();
  return region;
}

// The number of moves in each of the first `maxBatches` batches of a run of
// `query` for the hot container `hot`, read as SqlMoveType reads them.
std::vector<std::size_t> callMoveType(
    SqlQuery& query,
    std::string_view hot,
    std::size_t maxBatches,
    const entities::Universe& universe,
    const GetContainer& getContainer) {
  query.setParameter(kHotParameter, hot);
  MoveSetBatchReader reader(query, universe, getContainer);
  std::vector<std::size_t> moves;
  while (moves.size() < maxBatches) {
    const auto batch = reader.nextBatch();
    if (batch.empty()) {
      break;
    }
    auto& count = moves.emplace_back(0);
    for (const auto& moveSet : batch) {
      count += moveSet.size();
    }
  }
  return moves;
}

std::int64_t count(SqlQuery& query) {
  std::int64_t result = 0;
  query.forEachRow([&](std::span<const SqlValue> row) {
    result = std::get<std::int64_t>(row.front());
  });
  return result;
}

void check(bool ok, std::string_view query) {
  if (!ok) {
    throw std::logic_error(
        fmt::format("The {} query didn't return the expected rows", query));
  }
}

void printPlan(
    SqlDatabase& database,
    std::string_view name,
    std::string_view sql) {
  auto plan = database.prepare(fmt::format("EXPLAIN QUERY PLAN {}", sql));
  fmt::print("{}:\n", name);
  // By step: its depth in the plan.
  folly::F14FastMap<std::int64_t, int> depths;
  plan.forEachRow([&](std::span<const SqlValue> row) {
    const auto step = std::get<std::int64_t>(row[0]);
    const auto parent = depths.find(std::get<std::int64_t>(row[1]));
    const int depth = parent == depths.end() ? 1 : parent->second + 1;
    depths[step] = depth;
    fmt::print("{:{}}{}\n", "", 2 * depth, std::get<std::string_view>(row[3]));
  });
}

} // namespace

} // namespace facebook::rebalancer::benchmarks

int main(int argc, char** argv) {
  using namespace facebook::rebalancer;
  using namespace facebook::rebalancer::benchmarks;
  const folly::Init init(&argc, &argv);

  const auto region = buildRegion();
  const auto& universe = *region.universe;
  const Assignment assignment(universe.getContainers().getInitialAssignment());
  const GetContainer getContainer = [&assignment](entities::ObjectId object) {
    return assignment.getContainer(object);
  };
  const auto database = makeSqlDatabase(&universe, getContainer);
  auto scanSleds = database->prepare(kScanSledsQuery);
  auto scanFences = database->prepare(kScanFencesQuery);
  const auto sledMateSwapsSql =
      fmt::format(fmt::runtime(kSledMateSwapsQuery), fmt::arg("join", "JOIN"));
  const auto sledMateSwapsCrossJoinSql = fmt::format(
      fmt::runtime(kSledMateSwapsQuery), fmt::arg("join", "CROSS JOIN"));
  if (FLAGS_print_plans) {
    const std::map<std::string_view, std::string_view> nameToSql = {
        {"PartialSledSwaps", kPartialSledSwapsQuery},
        {"SledMateSwaps", sledMateSwapsSql},
        {"SledMateSwapsCrossJoin", sledMateSwapsCrossJoinSql},
        {"SharedSledSwaps", kSharedSledSwapsQuery},
        {"FreeWholeSleds", kFreeWholeSledsQuery},
    };
    for (const auto& [name, sql] : nameToSql) {
      printPlan(*database, name, sql);
    }
    return 0;
  }
  auto partialSledSwaps = database->prepare(kPartialSledSwapsQuery);
  auto sledMateSwaps = database->prepare(sledMateSwapsSql);
  auto sledMateSwapsCrossJoin = database->prepare(sledMateSwapsCrossJoinSql);
  auto sharedSledSwaps = database->prepare(kSharedSledSwapsQuery);
  auto freeWholeSleds = database->prepare(kFreeWholeSledsQuery);
  database->buildIndexes();

  const auto call = [&](SqlQuery& query,
                        std::string_view hot,
                        std::size_t maxBatches = kAllBatches) {
    return callMoveType(query, hot, maxBatches, universe, getContainer);
  };

  check(
      count(scanSleds) == kServers * kPartsPerServer &&
          count(scanFences) ==
              static_cast<std::int64_t>(region.reservationParts),
      "scan");
  // One batch per VMVM part on a partial sled, which swaps with each of the
  // 10 best empty servers.
  check(
      region.emptyServersOnWholeSledsOfLsst0 >= 10 &&
          call(partialSledSwaps, "vmvm") ==
              std::vector<std::size_t>(region.vmvmPartsOnPartialSleds, 20),
      "partial sled swaps");
  // 50 batches, one per idle VMVM part. Only CROSS JOIN is checked: JOIN takes
  // a minute for the same query.
  check(call(sledMateSwapsCrossJoin, "vmvm").size() == 50, "sled mate swaps");
  check(
      !call(sharedSledSwaps, "vmvm").empty() &&
          call(sharedSledSwaps, "r100").empty(),
      "shared sled swaps");
  const auto freed = call(freeWholeSleds, "r100");
  check(!freed.empty() && freed.size() <= 50, "free whole sleds");

  const auto addScan = [&](const char* name, SqlQuery& query) {
    folly::addBenchmark(__FILE__, name, [&query](unsigned iterations) {
      for ([[maybe_unused]] const auto i : folly::irange(iterations)) {
        folly::doNotOptimizeAway(count(query));
      }
      return iterations;
    });
  };
  const auto addCall = [&](const char* name,
                           SqlQuery& query,
                           std::string_view hot,
                           std::size_t maxBatches = kAllBatches) {
    folly::addBenchmark(
        __FILE__, name, [&call, &query, hot, maxBatches](unsigned iterations) {
          for ([[maybe_unused]] const auto i : folly::irange(iterations)) {
            folly::doNotOptimizeAway(call(query, hot, maxBatches));
          }
          return iterations;
        });
  };
  addScan("ScanSledColumn", scanSleds);
  addScan("ScanFenceColumn", scanFences);
  addCall("PartialSledSwaps", partialSledSwaps, "vmvm", /*maxBatches=*/1);
  addCall("SledMateSwaps", sledMateSwaps, "vmvm");
  addCall("SledMateSwapsCrossJoin", sledMateSwapsCrossJoin, "vmvm");
  addCall("SharedSledSwaps", sharedSledSwaps, "vmvm");
  addCall("SharedSledSwapsOutsideFences", sharedSledSwaps, "r100");
  addCall("FreeWholeSleds", freeWholeSleds, "r100");
  folly::runBenchmarks();
  return 0;
}
