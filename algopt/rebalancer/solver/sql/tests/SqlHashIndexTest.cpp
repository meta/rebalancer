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

#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/sql/SqlHashIndex.h"
#include "algopt/rebalancer/solver/sql/SqlTable.h"

#include <fmt/format.h>
#include <folly/container/irange.h>
#include <folly/Overload.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <random>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace facebook::rebalancer::tests {

namespace {

// NULL, an integer, a real number or text.
using Cell = std::variant<std::monostate, std::int64_t, double, std::string>;

// A table named cells, whose cells tests set.
class CellsTable : public SqlTable {
 public:
  CellsTable(
      const std::vector<std::string>& columns,
      std::vector<std::vector<Cell>> rows)
      : rows_(std::move(rows)) {
    for (const auto& column : columns) {
      columns_.push_back({column});
    }
  }

  std::string_view getName() const override {
    return "cells";
  }

  const std::vector<SqlColumn>& getColumns() const override {
    return columns_;
  }

  std::size_t getRowCount() const override {
    return rows_.size();
  }

  SqlValue getValue(std::size_t row, std::size_t column) const override {
    return std::visit(
        folly::overload(
            [](std::monostate) { return SqlValue(); },
            [](std::int64_t value) { return SqlValue(value); },
            [](double value) { return SqlValue(value); },
            [](const std::string& text) {
              return SqlValue(std::string_view(text));
            }),
        rows_.at(row).at(column));
  }

  std::vector<std::size_t> getChangedRows(
      const MoveSet& /*moves*/) const override {
    return {};
  }

  void set(std::size_t row, std::size_t column, Cell cell) {
    rows_.at(row).at(column) = std::move(cell);
  }

 private:
  std::vector<SqlColumn> columns_;
  std::vector<std::vector<Cell>> rows_;
};

// The rows that `index` finds for `values`, in increasing order.
std::vector<std::size_t> lookUp(
    const SqlHashIndex& index,
    const std::vector<SqlValue>& values) {
  const auto rows = index.find(values);
  std::vector<std::size_t> sortedRows(rows.begin(), rows.end());
  std::ranges::sort(sortedRows);
  return sortedRows;
}

TEST(SqlHashIndexTest, FindsTheRowsOfAValue) {
  const CellsTable table(
      {"name", "grp"}, {{"a", "g1"}, {"b", "g2"}, {"c", "g1"}, {"d", "g1"}});
  const SqlHashIndex index(table, {1});
  EXPECT_THAT(lookUp(index, {"g1"}), testing::ElementsAre(0, 2, 3));
  EXPECT_THAT(lookUp(index, {"g2"}), testing::ElementsAre(1));
  EXPECT_THAT(lookUp(index, {"g3"}), testing::IsEmpty());
}

TEST(SqlHashIndexTest, FindsTheRowsOfSeveralValues) {
  const CellsTable table(
      {"name", "grp", "kind"},
      {{"a", "g1", "k1"},
       {"b", "g1", "k2"},
       {"c", "g2", "k1"},
       {"d", "g1", "k1"}});
  const SqlHashIndex index(table, {1, 2});
  EXPECT_THAT(index.getColumns(), testing::ElementsAre(1, 2));
  EXPECT_THAT(lookUp(index, {"g1", "k1"}), testing::ElementsAre(0, 3));
  EXPECT_THAT(lookUp(index, {"g1", "k2"}), testing::ElementsAre(1));
  // The values follow the order of the columns.
  EXPECT_THAT(lookUp(index, {"k1", "g1"}), testing::IsEmpty());
}

TEST(SqlHashIndexTest, FindsNumbersByTheirValue) {
  const CellsTable table(
      {"value"},
      {{std::int64_t{42}}, {42.0}, {42.5}, {"42"}, {std::int64_t{0}}, {-0.0}});
  const SqlHashIndex index(table, {0});
  EXPECT_THAT(lookUp(index, {std::int64_t{42}}), testing::ElementsAre(0, 1));
  EXPECT_THAT(lookUp(index, {42.0}), testing::ElementsAre(0, 1));
  EXPECT_THAT(lookUp(index, {42.5}), testing::ElementsAre(2));
  EXPECT_THAT(lookUp(index, {"42"}), testing::ElementsAre(3));
  EXPECT_THAT(lookUp(index, {0.0}), testing::ElementsAre(4, 5));
}

TEST(SqlHashIndexTest, FindsNullLikeAnyValue) {
  const CellsTable table({"grp"}, {{Cell()}, {"g1"}, {Cell()}});
  const SqlHashIndex index(table, {0});
  EXPECT_THAT(lookUp(index, {SqlValue()}), testing::ElementsAre(0, 2));
}

TEST(SqlHashIndexTest, CountsDistinctValues) {
  CellsTable table({"grp"}, {{"g1"}, {"g2"}, {"g1"}, {Cell()}});
  SqlHashIndex index(table, {0});
  EXPECT_EQ(index.getKeyCount(), 3);
  table.set(1, 0, "g1");
  index.update(std::vector<std::size_t>{1});
  EXPECT_EQ(index.getKeyCount(), 2);
}

TEST(SqlHashIndexTest, MovesUpdatedRowsToTheirNewValues) {
  CellsTable table(
      {"name", "grp"}, {{"a", "g1"}, {"b", "g2"}, {"c", "g1"}, {"d", Cell()}});
  SqlHashIndex index(table, {1});
  table.set(0, 1, "g2");
  table.set(2, 1, Cell());
  table.set(3, 1, "g1");
  // Row 1 didn't change.
  index.update(std::vector<std::size_t>{3, 2, 1, 0});
  EXPECT_THAT(lookUp(index, {"g1"}), testing::ElementsAre(3));
  EXPECT_THAT(lookUp(index, {"g2"}), testing::ElementsAre(0, 1));
  EXPECT_THAT(lookUp(index, {SqlValue()}), testing::ElementsAre(2));
}

TEST(SqlHashIndexTest, KeepsLookupsUpToDate) {
  std::mt19937 random(1);
  // One of 4 groups, or NULL.
  const auto randomGroup = [&] {
    const auto group = random() % 5;
    return group == 4 ? Cell() : Cell(fmt::format("g{}", group));
  };
  // One of 3 kinds.
  const auto randomKind = [&] {
    return Cell(fmt::format("k{}", random() % 3));
  };
  std::vector<std::vector<Cell>> rows;
  for (const auto row : folly::irange(100)) {
    rows.push_back({fmt::format("i{}", row), randomGroup(), randomKind()});
  }
  CellsTable table({"item", "grp", "kind"}, std::move(rows));
  SqlHashIndex index(table, {1, 2});
  const std::vector<std::string> groups{"g0", "g1", "g2", "g3"};
  const std::vector<std::string> kinds{"k0", "k1", "k2"};
  for ([[maybe_unused]] const auto step : folly::irange(100)) {
    // 1 to 3 rows change.
    std::vector<std::size_t> changedRows;
    for ([[maybe_unused]] const auto change : folly::irange(1 + random() % 3)) {
      const auto row = random() % 100;
      table.set(row, 1, randomGroup());
      table.set(row, 2, randomKind());
      changedRows.push_back(row);
    }
    index.update(changedRows);
    std::vector<SqlValue> groupValues{SqlValue()};
    for (const auto& group : groups) {
      groupValues.emplace_back(std::string_view(group));
    }
    for (const auto& group : groupValues) {
      for (const auto& kind : kinds) {
        const SqlValue kindValue{std::string_view(kind)};
        std::vector<std::size_t> expected;
        for (const auto row : folly::irange(table.getRowCount())) {
          if (table.getValue(row, 1) == group &&
              table.getValue(row, 2) == kindValue) {
            expected.push_back(row);
          }
        }
        EXPECT_EQ(lookUp(index, {group, kindValue}), expected) << kind;
      }
    }
  }
}

TEST(SqlHashIndexTest, RejectsColumnsTheTableDoesNotHave) {
  const CellsTable table({"name"}, {{"a"}});
  EXPECT_THAT(
      [&] { SqlHashIndex(table, {0, 1}); },
      testing::ThrowsMessage<std::invalid_argument>(testing::HasSubstr(
          "Table cells has no column 1 to index: it has 1 columns")));
}

TEST(SqlHashIndexTest, RejectsRowsTheTableDoesNotHave) {
  CellsTable table({"grp"}, {{"g1"}, {"g2"}});
  SqlHashIndex index(table, {0});
  table.set(0, 0, "g2");
  EXPECT_THAT(
      [&] { index.update(std::vector<std::size_t>{0, 2}); },
      testing::ThrowsMessage<std::out_of_range>(testing::HasSubstr(
          "Table cells has no row 2 to update in an index: it has 2 rows")));
  // Not even row 0 moved.
  EXPECT_THAT(lookUp(index, {"g1"}), testing::ElementsAre(0));
}

TEST(SqlHashIndexTest, RejectsLookupsWithoutOneValuePerColumn) {
  const CellsTable table({"name", "grp"}, {{"a", "g1"}});
  const SqlHashIndex index(table, {1});
  EXPECT_THAT(
      [&] { lookUp(index, {"a", "g1"}); },
      testing::ThrowsMessage<std::invalid_argument>(testing::HasSubstr(
          "An index of table cells on 1 columns can't look up 2 values")));
}

} // namespace

} // namespace facebook::rebalancer::tests
