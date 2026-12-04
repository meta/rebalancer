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

#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/sql/SqlTable.h"

#include <folly/Function.h>

#include <cstddef>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace facebook::rebalancer {

/**
 * A query prepared by an SqlDatabase. It must not outlive its database.
 */
class SqlQuery {
 public:
  SqlQuery(SqlQuery&& other) noexcept;
  SqlQuery& operator=(SqlQuery&& other) noexcept;
  ~SqlQuery();

  // The parameters the query uses, such as ":hot_host", in order of first
  // appearance.
  const std::vector<std::string>& getParameters() const;

  // The number of columns in each result row.
  std::size_t getColumnCount() const;

  // Sets a parameter for the next runs, and ends the run under way, if any. A
  // parameter the query doesn't use is ignored, and one that is never set is
  // NULL.
  void setParameter(std::string_view name, SqlValue value);

  // Calls `onRow` with the next result row, starting a run from the first row
  // if none is under way. Returns false, without calling `onRow`, once the rows
  // run out, and keeps doing so until reset() or setParameter(). Text in the
  // row is valid only during the call. If `onRow` throws, the run ends.
  bool nextRow(folly::FunctionRef<void(std::span<const SqlValue>)> onRow);

  // Ends the run under way, if any, so that nextRow() starts from the first
  // row.
  void reset();

  // Runs the query from the start, and calls `onRow` with each result row.
  // Text in a row is valid only during its call. Ends the run under way, if
  // any, and leaves none.
  void forEachRow(folly::FunctionRef<void(std::span<const SqlValue>)> onRow);

 private:
  friend class SqlDatabase;
  struct Impl;

  explicit SqlQuery(std::unique_ptr<Impl> impl);

  std::unique_ptr<Impl> impl_;
};

/**
 * An in-memory SQL database whose tables are SqlTables and whose queries only
 * read. Databases are independent of each other. Use each one, and its
 * queries, on one thread at a time.
 */
class SqlDatabase {
 public:
  SqlDatabase();
  SqlDatabase(const SqlDatabase&) = delete;
  SqlDatabase& operator=(const SqlDatabase&) = delete;
  SqlDatabase(SqlDatabase&&) = delete;
  SqlDatabase& operator=(SqlDatabase&&) = delete;
  ~SqlDatabase();

  // Lets queries read `table` by its name. Throws std::invalid_argument if
  // another table has that name, or if two of its columns have names SQL can't
  // tell apart: SQL compares names ignoring case.
  void addTable(std::unique_ptr<SqlTable> table);

  // Throws std::invalid_argument unless `sql` holds exactly one valid statement
  // that only reads, and names its parameters, as in ":host".
  SqlQuery prepare(std::string_view sql);

  // Builds the indexes that the queries prepared so far request, unless they
  // are built already, so that their runs look rows up by value instead of
  // reading whole tables (see SqlHashIndex). For each plan that SQLite
  // considers, a query requests an index of each table on the columns that the
  // plan compares with equalities with BINARY collation, such as `x = :name` or
  // `a.x = b.x`. Runs look rows up by text, and read every row to compare with
  // numbers.
  void buildIndexes();

  // Call after applying `moves`, before the next query run, so that lookups
  // find the rows that `moves` changed by their new values.
  void update(const MoveSet& moves);

 private:
  struct Impl;

  std::unique_ptr<Impl> impl_;
};

} // namespace facebook::rebalancer
