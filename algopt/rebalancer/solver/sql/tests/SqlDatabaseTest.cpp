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
#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include <fmt/format.h>
#include <folly/container/irange.h>
#include <folly/Overload.h>
#include <gmock/gmock.h>
#include <gtest/gtest.h>

#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace facebook::rebalancer::tests {

namespace {

// A query result that outlives the query: text is copied.
using Value = std::variant<std::monostate, std::int64_t, double, std::string>;
using Row = std::vector<Value>;
using Rows = std::vector<Row>;

const Value kNull;

class FixedTable : public SqlTable {
 public:
  FixedTable(
      std::string name,
      std::vector<SqlColumn> columns,
      std::vector<std::vector<SqlValue>> rows)
      : name_(std::move(name)),
        columns_(std::move(columns)),
        rows_(std::move(rows)) {}

  std::string_view getName() const override {
    return name_;
  }

  const std::vector<SqlColumn>& getColumns() const override {
    return columns_;
  }

  std::size_t getRowCount() const override {
    return rows_.size();
  }

  SqlValue getValue(std::size_t row, std::size_t column) const override {
    return rows_.at(row).at(column);
  }

  std::vector<std::size_t> getChangedRows(
      const MoveSet& /*moves*/) const override {
    return {};
  }

 private:
  std::string name_;
  std::vector<SqlColumn> columns_;
  std::vector<std::vector<SqlValue>> rows_;
};

class BrokenTable : public FixedTable {
 public:
  BrokenTable() : FixedTable("broken", {{"cell"}}, {{SqlValue{}}}) {}

  [[noreturn]] SqlValue getValue(std::size_t /*row*/, std::size_t /*column*/)
      const override {
    throw std::runtime_error("this cell is broken");
  }
};

// A table whose row count fails once broken.
class BrokenCountTable : public FixedTable {
 public:
  BrokenCountTable() : FixedTable("broken_count", {{"cell"}}, {{SqlValue{}}}) {}

  void breakRowCount() {
    broken_ = true;
  }

  std::size_t getRowCount() const override {
    if (broken_) {
      throw std::runtime_error("this row count is broken");
    }
    return FixedTable::getRowCount();
  }

 private:
  bool broken_ = false;
};

// Tasks with their host, CPU count and load; t3 has no host or load.
std::unique_ptr<SqlTable> makeTasks() {
  return std::make_unique<FixedTable>(
      "tasks",
      std::vector<SqlColumn>{{"task"}, {"host"}, {"cpus"}, {"load"}},
      std::vector<std::vector<SqlValue>>{
          {"t1", "h1", std::int64_t{2}, 0.5},
          {"t2", "h1", std::int64_t{1}, 0.25},
          {"t3", SqlValue{}, std::int64_t{4}, SqlValue{}},
      });
}

Value copy(const SqlValue& value) {
  return std::visit(
      folly::overload(
          [](std::string_view text) -> Value { return std::string(text); },
          [](auto other) -> Value { return other; }),
      value);
}

Row copyRow(std::span<const SqlValue> row) {
  Row values;
  for (const auto& value : row) {
    values.push_back(copy(value));
  }
  return values;
}

Rows readRows(SqlQuery& query) {
  Rows rows;
  query.forEachRow(
      [&](std::span<const SqlValue> row) { rows.push_back(copyRow(row)); });
  return rows;
}

std::optional<Row> readNextRow(SqlQuery& query) {
  std::optional<Row> row;
  query.nextRow(
      [&](std::span<const SqlValue> values) { row = copyRow(values); });
  return row;
}

Rows query(SqlDatabase& database, std::string_view sql) {
  auto prepared = database.prepare(sql);
  return readRows(prepared);
}

void expectInvalid(
    SqlDatabase& database,
    std::string_view sql,
    std::string_view message) {
  EXPECT_THAT(
      [&] { database.prepare(sql); },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr(std::string(message))))
      << sql;
}

class SqlDatabaseTest : public ::testing::Test {
 protected:
  SqlDatabaseTest() {
    database_.addTable(makeTasks());
  }

  SqlDatabase database_;
};

TEST_F(SqlDatabaseTest, ReadsEachTypeFromATable) {
  EXPECT_EQ(
      query(database_, "SELECT * FROM tasks"),
      (Rows{
          {"t1", "h1", std::int64_t{2}, 0.5},
          {"t2", "h1", std::int64_t{1}, 0.25},
          {"t3", kNull, std::int64_t{4}, kNull},
      }));
}

TEST_F(SqlDatabaseTest, FiltersJoinsAndAggregatesTables) {
  EXPECT_EQ(
      query(
          database_,
          "SELECT a.task, b.task FROM tasks a JOIN tasks b "
          "ON a.host = b.host AND a.task < b.task"),
      (Rows{{"t1", "t2"}}));
  EXPECT_EQ(
      query(database_, "SELECT host, SUM(cpus) FROM tasks GROUP BY host"),
      (Rows{{kNull, std::int64_t{4}}, {"h1", std::int64_t{3}}}));
}

TEST_F(SqlDatabaseTest, ReadsEachTypeFromAParameter) {
  auto prepared = database_.prepare("SELECT :value");
  for (const SqlValue& value :
       {SqlValue{}, SqlValue{std::int64_t{7}}, SqlValue{1.5}, SqlValue{"h1"}}) {
    prepared.setParameter(":value", value);
    EXPECT_EQ(readRows(prepared), (Rows{{copy(value)}}));
  }
  prepared.setParameter(":value", "");
  EXPECT_EQ(readRows(prepared), (Rows{{""}}));
}

TEST_F(SqlDatabaseTest, KeepsParametersAcrossRuns) {
  auto prepared =
      database_.prepare("SELECT task FROM tasks WHERE host = :host");
  prepared.setParameter(":host", "h1");
  EXPECT_EQ(readRows(prepared), (Rows{{"t1"}, {"t2"}}));
  EXPECT_EQ(readRows(prepared), (Rows{{"t1"}, {"t2"}}));
  prepared.setParameter(":host", "h2");
  EXPECT_TRUE(readRows(prepared).empty());
}

TEST_F(SqlDatabaseTest, IgnoresUnusedParametersAndReadsUnsetOnesAsNull) {
  auto prepared = database_.prepare("SELECT :set, :unset");
  prepared.setParameter(":set", "h1");
  prepared.setParameter(":unused", "ignored");
  EXPECT_EQ(readRows(prepared), (Rows{{"h1", kNull}}));
}

TEST_F(SqlDatabaseTest, ListsParametersAndColumns) {
  const auto prepared = database_.prepare("SELECT :b, :a, :b");
  EXPECT_EQ(prepared.getParameters(), (std::vector<std::string>{":b", ":a"}));
  EXPECT_EQ(prepared.getColumnCount(), 3);
  EXPECT_TRUE(database_.prepare("SELECT 1").getParameters().empty());
}

TEST_F(SqlDatabaseTest, RejectsParametersWithoutNames) {
  expectInvalid(database_, "SELECT ?", "must be named");
  expectInvalid(database_, "SELECT ?1", "must be named");
}

TEST_F(SqlDatabaseTest, StartsEachRunOver) {
  auto prepared = database_.prepare("SELECT task FROM tasks");
  int rowCount = 0;
  EXPECT_THROW(
      prepared.forEachRow([&](std::span<const SqlValue> /*row*/) {
        if (++rowCount == 2) {
          throw std::runtime_error("stop at the second row");
        }
      }),
      std::runtime_error);
  EXPECT_EQ(readRows(prepared), (Rows{{"t1"}, {"t2"}, {"t3"}}));
}

TEST_F(SqlDatabaseTest, ReadsRowsOneAtATime) {
  auto prepared = database_.prepare("SELECT task FROM tasks");
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
  EXPECT_EQ(readNextRow(prepared), (Row{"t2"}));
  EXPECT_EQ(readNextRow(prepared), (Row{"t3"}));
  int calls = 0;
  EXPECT_FALSE(
      prepared.nextRow([&](std::span<const SqlValue> /*row*/) { ++calls; }));
  EXPECT_FALSE(
      prepared.nextRow([&](std::span<const SqlValue> /*row*/) { ++calls; }));
  EXPECT_EQ(calls, 0);
}

TEST_F(SqlDatabaseTest, StartsOverOnReset) {
  auto prepared = database_.prepare("SELECT task FROM tasks");
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
  prepared.reset();
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
  EXPECT_EQ(readNextRow(prepared), (Row{"t2"}));
  EXPECT_EQ(readNextRow(prepared), (Row{"t3"}));
  EXPECT_EQ(readNextRow(prepared), std::nullopt);
  prepared.reset();
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
}

TEST_F(SqlDatabaseTest, StartsOverWhenAParameterIsSet) {
  auto prepared =
      database_.prepare("SELECT task FROM tasks WHERE task != :task");
  prepared.setParameter(":task", "t1");
  EXPECT_EQ(readNextRow(prepared), (Row{"t2"}));
  prepared.setParameter(":task", "t2");
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
  EXPECT_EQ(readNextRow(prepared), (Row{"t3"}));
  EXPECT_EQ(readNextRow(prepared), std::nullopt);
  prepared.setParameter(":task", "t3");
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
}

TEST_F(SqlDatabaseTest, RunsForEachRowFromTheStart) {
  auto prepared = database_.prepare("SELECT task FROM tasks");
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
  EXPECT_EQ(readRows(prepared), (Rows{{"t1"}, {"t2"}, {"t3"}}));
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
}

TEST_F(SqlDatabaseTest, EndsTheRunOnErrors) {
  database_.addTable(std::make_unique<BrokenTable>());
  for (const std::string_view sql :
       {"SELECT task FROM tasks UNION ALL SELECT cell FROM broken",
        "SELECT task FROM tasks UNION ALL SELECT x'00'"}) {
    auto prepared = database_.prepare(sql);
    EXPECT_EQ(readNextRow(prepared), (Row{"t1"})) << sql;
    EXPECT_EQ(readNextRow(prepared), (Row{"t2"})) << sql;
    EXPECT_EQ(readNextRow(prepared), (Row{"t3"})) << sql;
    EXPECT_THROW(
        prepared.nextRow([](std::span<const SqlValue> /*row*/) {}),
        std::runtime_error)
        << sql;
    EXPECT_EQ(readNextRow(prepared), (Row{"t1"})) << sql;
  }
}

TEST_F(SqlDatabaseTest, EndsTheRunWhenTheCallbackThrows) {
  auto prepared = database_.prepare("SELECT task FROM tasks");
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
  EXPECT_THROW(
      prepared.nextRow([](std::span<const SqlValue> row) {
        if (!row.empty()) {
          throw std::runtime_error("stop at the second row");
        }
      }),
      std::runtime_error);
  EXPECT_EQ(readNextRow(prepared), (Row{"t1"}));
}

TEST_F(SqlDatabaseTest, RunsQueriesSideBySide) {
  auto ascending = database_.prepare("SELECT task FROM tasks ORDER BY task");
  auto descending =
      database_.prepare("SELECT task FROM tasks ORDER BY task DESC");
  EXPECT_EQ(readNextRow(ascending), (Row{"t1"}));
  EXPECT_EQ(readNextRow(descending), (Row{"t3"}));
  EXPECT_EQ(readNextRow(ascending), (Row{"t2"}));
  EXPECT_EQ(readNextRow(descending), (Row{"t2"}));
  EXPECT_EQ(readNextRow(ascending), (Row{"t3"}));
  EXPECT_EQ(readNextRow(descending), (Row{"t1"}));
}

TEST_F(SqlDatabaseTest, RejectsInvalidSql) {
  expectInvalid(database_, "SELEC 1", "syntax error");
  expectInvalid(database_, "SELECT * FROM hosts", "no such table: hosts");
  expectInvalid(database_, "SELECT rack FROM tasks", "no such column: rack");
  expectInvalid(database_, "SELECT nope(1)", "no such function: nope");
  expectInvalid(database_, "SELECT \"rack\" FROM tasks", "no such column");
  expectInvalid(database_, "", "holds no statement");
  expectInvalid(database_, " -- a comment", "holds no statement");
  expectInvalid(database_, "SELECT 1; SELECT 2", "single statement");
  expectInvalid(database_, "SELECT 1; SELEC 2", "single statement");
}

TEST_F(SqlDatabaseTest, AcceptsATrailingSemicolonAndComments) {
  EXPECT_EQ(
      query(database_, "SELECT 1; -- done\n/* end */"),
      (Rows{{std::int64_t{1}}}));
}

TEST_F(SqlDatabaseTest, OnlyReads) {
  for (const auto* sql :
       {"CREATE TABLE t(x)",
        "CREATE TEMP TABLE t(x)",
        "CREATE TEMP VIEW v AS SELECT 1",
        "ATTACH DATABASE ':memory:' AS other",
        "PRAGMA user_version",
        "PRAGMA user_version = 1",
        "BEGIN"}) {
    expectInvalid(database_, sql, "not authorized");
  }
  expectInvalid(database_, "VACUUM", "must only read");
  // Writes to a table stop at the authorizer or at the table itself.
  for (const auto* sql :
       {"UPDATE tasks SET host = 'h2'",
        "DELETE FROM tasks",
        "INSERT INTO tasks (task) VALUES ('t4')"}) {
    EXPECT_THAT(
        [&] { database_.prepare(sql); },
        testing::ThrowsMessage<std::invalid_argument>(
            testing::ContainsRegex("not authorized|may not be modified")))
        << sql;
  }
}

TEST_F(SqlDatabaseTest, CannotLoadExtensions) {
  auto prepared = database_.prepare("SELECT load_extension('nope')");
  EXPECT_THROW(readRows(prepared), std::runtime_error);
}

TEST_F(SqlDatabaseTest, ThrowsOnErrorsWhileRunning) {
  auto prepared = database_.prepare("SELECT abs(-9223372036854775807 - 1)");
  EXPECT_THAT(
      [&] { readRows(prepared); },
      testing::ThrowsMessage<std::runtime_error>(
          testing::HasSubstr("integer overflow")));
}

TEST_F(SqlDatabaseTest, RejectsBinaryResults) {
  auto prepared = database_.prepare("SELECT x'00'");
  EXPECT_THAT(
      [&] { readRows(prepared); },
      testing::ThrowsMessage<std::runtime_error>(
          testing::HasSubstr("binary values")));
}

TEST_F(SqlDatabaseTest, ReportsErrorsFromTables) {
  database_.addTable(std::make_unique<BrokenTable>());
  auto prepared = database_.prepare("SELECT cell FROM broken");
  EXPECT_THAT(
      [&] { readRows(prepared); },
      testing::ThrowsMessage<std::runtime_error>(
          testing::HasSubstr("this cell is broken")));
}

TEST_F(SqlDatabaseTest, ReportsRowCountErrorsFromTables) {
  auto table = std::make_unique<BrokenCountTable>();
  auto* broken = table.get();
  database_.addTable(std::move(table));
  auto prepared = database_.prepare("SELECT cell FROM broken_count");
  broken->breakRowCount();
  EXPECT_THAT(
      [&] { readRows(prepared); },
      testing::ThrowsMessage<std::runtime_error>(
          testing::HasSubstr("this row count is broken")));
  EXPECT_THAT(
      [&] { database_.prepare("SELECT cell FROM broken_count"); },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("this row count is broken")));
}

TEST_F(SqlDatabaseTest, RejectsTablesWithTheSameName) {
  for (const auto* name : {"tasks", "TASKS"}) {
    EXPECT_THAT(
        [&] {
          database_.addTable(
              std::make_unique<FixedTable>(
                  name,
                  std::vector<SqlColumn>{{"task"}},
                  std::vector<std::vector<SqlValue>>{}));
        },
        testing::ThrowsMessage<std::invalid_argument>(
            testing::HasSubstr("already has a table named")));
  }
}

TEST_F(SqlDatabaseTest, RejectsColumnsWithTheSameName) {
  EXPECT_THAT(
      [&] {
        database_.addTable(
            std::make_unique<FixedTable>(
                "hosts",
                std::vector<SqlColumn>{{"host"}, {"rack"}, {"Host"}},
                std::vector<std::vector<SqlValue>>{}));
      },
      testing::ThrowsMessage<std::invalid_argument>(
          testing::HasSubstr("two columns named host")));
}

TEST_F(SqlDatabaseTest, QuotesNames) {
  database_.addTable(
      std::make_unique<FixedTable>(
          "odd hosts",
          std::vector<SqlColumn>{{"my \"odd\" host"}, {"rack-row"}},
          std::vector<std::vector<SqlValue>>{{"h1", "r1"}}));
  EXPECT_EQ(
      query(
          database_,
          "SELECT \"my \"\"odd\"\" host\", \"rack-row\" FROM \"odd hosts\""),
      (Rows{{"h1", "r1"}}));
}

TEST(SqlDatabasesTest, KeepTheirTablesApart) {
  SqlDatabase first;
  first.addTable(makeTasks());
  SqlDatabase second;
  second.addTable(
      std::make_unique<FixedTable>(
          "tasks",
          std::vector<SqlColumn>{{"task"}},
          std::vector<std::vector<SqlValue>>{{"other"}}));
  EXPECT_EQ(
      query(first, "SELECT task FROM tasks"), (Rows{{"t1"}, {"t2"}, {"t3"}}));
  EXPECT_EQ(query(second, "SELECT task FROM tasks"), (Rows{{"other"}}));

  SqlDatabase empty;
  expectInvalid(empty, "SELECT task FROM tasks", "no such table: tasks");
}

// Items i0 to i<size - 1>, with their number, in group g<number % 10>, except
// for the multiples of 10, which are in no group, and in pair p<number / 2>.
// Counts the cells that queries read.
class ItemsTable : public SqlTable {
 public:
  explicit ItemsTable(std::size_t size) {
    for (const auto i : folly::irange(size)) {
      items_.push_back(fmt::format("i{}", i));
      pairs_.push_back(fmt::format("p{}", i / 2));
      groups_.push_back(
          i % 10 == 0 ? std::nullopt
                      : std::make_optional(fmt::format("g{}", i % 10)));
    }
  }

  std::string_view getName() const override {
    return "items";
  }

  const std::vector<SqlColumn>& getColumns() const override {
    return columns_;
  }

  std::size_t getRowCount() const override {
    return items_.size();
  }

  SqlValue getValue(std::size_t row, std::size_t column) const override {
    ++reads_;
    switch (column) {
      case 0:
        return std::string_view(items_.at(row));
      case 1:
        return groups_.at(row).has_value()
            ? SqlValue(std::string_view(*groups_.at(row)))
            : SqlValue();
      case 2:
        return static_cast<std::int64_t>(row);
      case 3:
        return std::string_view(pairs_.at(row));
      default:
        throw std::out_of_range(fmt::format("No column {}", column));
    }
  }

  std::vector<std::size_t> getChangedRows(
      const MoveSet& /*moves*/) const override {
    return changedRows_;
  }

  // Moves `row` to `group`, and reports it as the row that every move set
  // changes.
  void setGroup(std::size_t row, std::string group) {
    groups_.at(row) = std::move(group);
    changedRows_ = {row};
  }

  // The cells read since the last call.
  std::size_t takeReads() {
    return std::exchange(reads_, 0);
  }

 private:
  std::vector<SqlColumn> columns_{{"item"}, {"grp"}, {"number"}, {"pair"}};
  std::vector<std::string> items_;
  std::vector<std::string> pairs_;
  std::vector<std::optional<std::string>> groups_;
  std::vector<std::size_t> changedRows_;
  mutable std::size_t reads_ = 0;
};

// The items whose numbers are `numbers`, as rows of one column.
Rows items(const std::vector<int>& numbers) {
  Rows rows;
  for (const auto number : numbers) {
    rows.push_back({fmt::format("i{}", number)});
  }
  return rows;
}

class SqlLookupTest : public ::testing::Test {
 protected:
  SqlLookupTest() {
    auto items = std::make_unique<ItemsTable>(100);
    items_ = items.get();
    database_.addTable(std::move(items));
  }

  // Owned by database_.
  ItemsTable* items_ = nullptr;
  SqlDatabase database_;
};

TEST_F(SqlLookupTest, LooksRowsUpByValue) {
  auto query = database_.prepare("SELECT item FROM items WHERE grp = 'g3'");
  items_->takeReads();
  EXPECT_THAT(
      readRows(query),
      testing::UnorderedElementsAreArray(
          items({3, 13, 23, 33, 43, 53, 63, 73, 83, 93})));
  // The group and the item of each row found.
  EXPECT_LE(items_->takeReads(), 20);
}

TEST_F(SqlLookupTest, BuildsEachIndexOnceWhilePreparing) {
  database_.prepare("SELECT item FROM items WHERE grp = 'g3'");
  // The group of every row.
  EXPECT_GE(items_->takeReads(), 100);
  database_.prepare("SELECT number FROM items WHERE grp = :grp");
  EXPECT_EQ(items_->takeReads(), 0);
}

TEST_F(SqlLookupTest, LooksRowsUpInJoins) {
  auto query = database_.prepare(
      "SELECT b.item FROM items a JOIN items b ON b.grp = a.grp "
      "WHERE a.item = 'i3' AND b.item != a.item");
  items_->takeReads();
  EXPECT_THAT(
      readRows(query),
      testing::UnorderedElementsAreArray(
          items({13, 23, 33, 43, 53, 63, 73, 83, 93})));
  // Fewer than one column of the table.
  EXPECT_LT(items_->takeReads(), 100);
}

TEST_F(SqlLookupTest, JoinsByTheLookupsThatFindTheFewestRows) {
  // For each item of g3, the item of g2 in its pair. Looking the g2 items up by
  // group alone finds about 10 rows, and by group and pair, 1.
  auto query = database_.prepare(
      "SELECT a.item, b.item FROM items a JOIN items b "
      "ON b.pair = a.pair AND b.grp = 'g2' WHERE a.grp = 'g3'");
  items_->takeReads();
  Rows expected;
  for (const auto number : {3, 13, 23, 33, 43, 53, 63, 73, 83, 93}) {
    expected.push_back(
        {fmt::format("i{}", number), fmt::format("i{}", number - 1)});
  }
  EXPECT_THAT(readRows(query), testing::UnorderedElementsAreArray(expected));
  // A few cells of each of the 20 rows found, rather than of each of the 10
  // items of g2 for each item of g3.
  EXPECT_LT(items_->takeReads(), 100);
}

TEST_F(SqlLookupTest, LooksRowsUpByAllTheirEqualities) {
  auto query = database_.prepare(
      "SELECT item FROM items WHERE grp = 'g3' AND item = 'i13'");
  items_->takeReads();
  EXPECT_EQ(readRows(query), items({13}));
  // The group and the item of the one row found.
  EXPECT_LE(items_->takeReads(), 5);
}

TEST_F(SqlLookupTest, ReadsNothingWhenNoRowMatches) {
  auto unknown = database_.prepare("SELECT item FROM items WHERE grp = 'g99'");
  auto null = database_.prepare("SELECT item FROM items WHERE grp = NULL");
  items_->takeReads();
  EXPECT_THAT(readRows(unknown), testing::IsEmpty());
  EXPECT_THAT(readRows(null), testing::IsEmpty());
  EXPECT_EQ(items_->takeReads(), 0);
}

TEST_F(SqlLookupTest, LooksUpEachValueOfAList) {
  auto query = database_.prepare(
      "SELECT item FROM items WHERE grp IN ('g1', 'g2') AND number < 30 "
      "ORDER BY number");
  EXPECT_EQ(readRows(query), items({1, 2, 11, 12, 21, 22}));
}

TEST_F(SqlLookupTest, FindsNullOnlyWithIs) {
  auto equal = database_.prepare("SELECT item FROM items WHERE grp = NULL");
  auto is = database_.prepare(
      "SELECT item FROM items WHERE grp IS NULL AND number < 30");
  EXPECT_THAT(readRows(equal), testing::IsEmpty());
  EXPECT_EQ(readRows(is), items({0, 10, 20}));
}

TEST_F(SqlLookupTest, ReadsOtherCollationsRowByRow) {
  auto query = database_.prepare(
      "SELECT item FROM items WHERE grp = 'G3' COLLATE NOCASE AND number < 30");
  EXPECT_EQ(readRows(query), items({3, 13, 23}));
}

TEST_F(SqlLookupTest, FindsNumbersOnlyWithNumbers) {
  auto number = database_.prepare("SELECT item FROM items WHERE number = 42");
  auto text = database_.prepare(
      "SELECT item FROM items WHERE number = '42' OR number = CAST(42 AS TEXT)");
  EXPECT_EQ(readRows(number), items({42}));
  EXPECT_THAT(readRows(text), testing::IsEmpty());
}

TEST_F(SqlLookupTest, UpdatesTheIndexesOfChangedRows) {
  auto query = database_.prepare(
      "SELECT item FROM items WHERE grp = :grp AND number < 30");
  items_->setGroup(3, "g4");
  database_.update(MoveSet());
  query.setParameter(":grp", "g3");
  EXPECT_THAT(
      readRows(query), testing::UnorderedElementsAreArray(items({13, 23})));
  query.setParameter(":grp", "g4");
  EXPECT_THAT(
      readRows(query),
      testing::UnorderedElementsAreArray(items({3, 4, 14, 24})));
}

} // namespace

} // namespace facebook::rebalancer::tests
