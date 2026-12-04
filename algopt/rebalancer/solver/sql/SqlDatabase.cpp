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

#include "algopt/rebalancer/solver/sql/SqlDatabase.h"

#include "algopt/rebalancer/solver/sql/SqlHashIndex.h"

#include <sqlite3.h>

#include <fmt/format.h>
#include <folly/Overload.h>
#include <folly/ScopeGuard.h>
#include <folly/String.h>

#include <algorithm>
#include <exception>
#include <iterator>
#include <map>
#include <optional>
#include <span>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <vector>

namespace facebook::rebalancer {

namespace {

struct CloseConnection {
  void operator()(sqlite3* connection) const {
    sqlite3_close_v2(connection);
  }
};

struct FinalizeStatement {
  void operator()(sqlite3_stmt* statement) const {
    sqlite3_finalize(statement);
  }
};

// What the SQLite callbacks of one database share.
struct CallbackState {
  // SQLite runs the authorizer inside sqlite3_declare_vtab too.
  bool declaringTable = false;
};

// An index that the queries prepared so far requested.
struct IndexRequest {
  std::vector<std::size_t> columns;
  // Null until SqlDatabase::buildIndexes().
  std::unique_ptr<SqlHashIndex> index;
};

// What the virtual table module of one SqlTable needs.
struct Module {
  CallbackState* state = nullptr;
  const SqlTable* table = nullptr;
  std::string createTableSql;
  // A lookup's `idxNum` is 1 plus the position of its index here.
  std::vector<IndexRequest> indexes;
};

struct VirtualTable : sqlite3_vtab {
  Module* module = nullptr;
};

struct Cursor : sqlite3_vtab_cursor {
  // The rows that a lookup found, or none to read every row.
  std::optional<std::vector<std::size_t>> rows;
  std::size_t position = 0;
  // Read when the scan starts: xEof can't report errors.
  std::size_t rowCount = 0;

  std::size_t getRow() const {
    return rows.has_value() ? (*rows)[position] : position;
  }
};

// The rows that SQLite expects a lookup to find, whatever the data: SQLite
// assumes 10 for the indexes of its own tables.
constexpr std::size_t kLookupRows = 10;

Module& getModule(sqlite3_vtab* vtab) {
  return *static_cast<VirtualTable*>(vtab)->module;
}

const SqlTable& getTable(sqlite3_vtab_cursor* cursor) {
  return *getModule(cursor->pVtab).table;
}

// `values`, unless one of them isn't text.
std::optional<std::vector<SqlValue>> getTexts(
    std::span<sqlite3_value* const> values) {
  std::vector<SqlValue> texts;
  texts.reserve(values.size());
  for (auto* value : values) {
    if (sqlite3_value_type(value) != SQLITE_TEXT) {
      return std::nullopt;
    }
    // sqlite3_value_bytes must follow sqlite3_value_text.
    const auto* text = sqlite3_value_text(value);
    texts.emplace_back(
        std::string_view(
            reinterpret_cast<const char*>(text), sqlite3_value_bytes(value)));
  }
  return texts;
}

// SQLite reads text from a null pointer as NULL, so never pass one for text.
const char* getTextData(std::string_view text) {
  return text.empty() ? "" : text.data();
}

// Hands SQLite the message of an exception that must not cross its C frames.
int reportError(sqlite3_vtab* vtab, const std::exception& e) {
  sqlite3_free(vtab->zErrMsg);
  vtab->zErrMsg = sqlite3_mprintf("%s", e.what());
  return SQLITE_ERROR;
}

int authorizeReadsOnly(
    void* state,
    int action,
    const char* /*arg1*/,
    const char* /*arg2*/,
    const char* /*database*/,
    const char* /*trigger*/) {
  if (static_cast<const CallbackState*>(state)->declaringTable) {
    return SQLITE_OK;
  }
  switch (action) {
    case SQLITE_SELECT:
    case SQLITE_READ:
    case SQLITE_FUNCTION:
    case SQLITE_RECURSIVE:
      return SQLITE_OK;
    default:
      return SQLITE_DENY;
  }
}

int connect(
    sqlite3* connection,
    void* aux,
    int /*argc*/,
    const char* const* /*argv*/,
    sqlite3_vtab** vtab,
    char** error) {
  auto& module = *static_cast<Module*>(aux);
  module.state->declaringTable = true;
  const int result =
      sqlite3_declare_vtab(connection, module.createTableSql.c_str());
  module.state->declaringTable = false;
  if (result != SQLITE_OK) {
    *error = sqlite3_mprintf("%s", sqlite3_errmsg(connection));
    return result;
  }
  auto table = std::make_unique<VirtualTable>();
  table->module = &module;
  *vtab = table.release();
  return SQLITE_OK;
}

int disconnect(sqlite3_vtab* vtab) {
  const std::unique_ptr<VirtualTable> owned(static_cast<VirtualTable*>(vtab));
  return SQLITE_OK;
}

// Looks rows up by the usable equalities on columns, one per column, if there
// are any, and requests an index on those columns. SQLite checks every row
// again (`omit` stays 0), so lookups may find more rows than match.
int bestIndex(sqlite3_vtab* vtab, sqlite3_index_info* info) {
  try {
    auto& module = getModule(vtab);
    const auto rowCount = module.table->getRowCount();
    // By column: the constraint whose value lookups find.
    std::map<std::size_t, int> equalities;
    for (int i = 0; i < info->nConstraint; ++i) {
      const auto& constraint = info->aConstraint[i];
      const char* collation = sqlite3_vtab_collation(info, i);
      if (constraint.usable && constraint.iColumn >= 0 &&
          constraint.op == SQLITE_INDEX_CONSTRAINT_EQ &&
          (collation == nullptr || sqlite3_stricmp(collation, "BINARY") == 0)) {
        equalities.emplace(static_cast<std::size_t>(constraint.iColumn), i);
      }
    }
    if (equalities.empty()) {
      info->estimatedCost = static_cast<double>(rowCount);
      info->estimatedRows = static_cast<sqlite3_int64>(rowCount);
      return SQLITE_OK;
    }
    std::vector<std::size_t> columns;
    for (const auto& [column, constraint] : equalities) {
      columns.push_back(column);
      info->aConstraintUsage[constraint].argvIndex =
          static_cast<int>(columns.size());
    }
    auto request =
        std::ranges::find(module.indexes, columns, &IndexRequest::columns);
    if (request == module.indexes.end()) {
      module.indexes.push_back({.columns = std::move(columns)});
      request = std::prev(module.indexes.end());
    }
    info->idxNum = static_cast<int>(request - module.indexes.begin()) + 1;
    const auto rows = std::min(rowCount, kLookupRows);
    info->estimatedCost = static_cast<double>(rows);
    info->estimatedRows = static_cast<sqlite3_int64>(rows);
    return SQLITE_OK;
  } catch (const std::exception& e) {
    return reportError(vtab, e);
  }
}

int openCursor(sqlite3_vtab* /*vtab*/, sqlite3_vtab_cursor** cursor) {
  *cursor = std::make_unique<Cursor>().release();
  return SQLITE_OK;
}

int closeCursor(sqlite3_vtab_cursor* cursor) {
  const std::unique_ptr<Cursor> owned(static_cast<Cursor*>(cursor));
  return SQLITE_OK;
}

// Looks the rows up when bestIndex() picked a lookup, its index is built and
// every value is text. A number would miss rows: when the other side of `=` has
// numeric affinity, as in `x = CAST(:p AS INTEGER)`, SQLite converts text such
// as '42' to a number, which the index hashes apart. Finds no rows when a value
// is NULL, which `=` never matches. Otherwise, reads every row.
int filter(
    sqlite3_vtab_cursor* cursor,
    int idxNum,
    const char* /*idxStr*/,
    int argc,
    sqlite3_value** argv) {
  try {
    auto& scan = *static_cast<Cursor*>(cursor);
    const auto& module = getModule(cursor->pVtab);
    scan.position = 0;
    scan.rows.reset();
    if (idxNum > 0) {
      const auto& index =
          module.indexes.at(static_cast<std::size_t>(idxNum - 1)).index;
      const std::span values(argv, static_cast<std::size_t>(argc));
      if (std::ranges::any_of(values, [](sqlite3_value* value) {
            return sqlite3_value_type(value) == SQLITE_NULL;
          })) {
        scan.rows.emplace();
        return SQLITE_OK;
      }
      const auto texts = getTexts(values);
      if (index != nullptr && texts.has_value()) {
        const auto rows = index->find(*texts);
        scan.rows.emplace(rows.begin(), rows.end());
        return SQLITE_OK;
      }
    }
    scan.rowCount = module.table->getRowCount();
    return SQLITE_OK;
  } catch (const std::exception& e) {
    return reportError(cursor->pVtab, e);
  }
}

int next(sqlite3_vtab_cursor* cursor) {
  ++static_cast<Cursor*>(cursor)->position;
  return SQLITE_OK;
}

int eof(sqlite3_vtab_cursor* cursor) {
  const auto& scan = *static_cast<const Cursor*>(cursor);
  const auto end = scan.rows.has_value() ? scan.rows->size() : scan.rowCount;
  return scan.position >= end ? 1 : 0;
}

int column(sqlite3_vtab_cursor* cursor, sqlite3_context* context, int column) {
  try {
    std::visit(
        folly::overload(
            [&](std::monostate) { sqlite3_result_null(context); },
            [&](std::int64_t value) { sqlite3_result_int64(context, value); },
            [&](double value) { sqlite3_result_double(context, value); },
            [&](std::string_view value) {
              sqlite3_result_text(
                  context,
                  getTextData(value),
                  static_cast<int>(value.size()),
                  SQLITE_TRANSIENT);
            }),
        getTable(cursor).getValue(
            static_cast<Cursor*>(cursor)->getRow(),
            static_cast<std::size_t>(column)));
    return SQLITE_OK;
  } catch (const std::exception& e) {
    sqlite3_result_error(context, e.what(), -1);
    return SQLITE_ERROR;
  }
}

int rowid(sqlite3_vtab_cursor* cursor, sqlite3_int64* rowid) {
  *rowid = static_cast<sqlite3_int64>(static_cast<Cursor*>(cursor)->getRow());
  return SQLITE_OK;
}

// Eponymous-only (no xCreate) and read-only (no xUpdate).
constexpr sqlite3_module kModule = {
    .iVersion = 0,
    .xCreate = nullptr,
    .xConnect = connect,
    .xBestIndex = bestIndex,
    .xDisconnect = disconnect,
    .xDestroy = nullptr,
    .xOpen = openCursor,
    .xClose = closeCursor,
    .xFilter = filter,
    .xNext = next,
    .xEof = eof,
    .xColumn = column,
    .xRowid = rowid,
};

std::string quote(std::string_view name) {
  std::string quoted = "\"";
  for (const char c : name) {
    if (c == '"') {
      quoted += '"';
    }
    quoted += c;
  }
  return quoted + '"';
}

std::string makeCreateTableSql(const SqlTable& table) {
  std::vector<std::string> lowerNames;
  std::string columns;
  for (const auto& column : table.getColumns()) {
    folly::toLowerAscii(lowerNames.emplace_back(column.name));
    columns +=
        fmt::format("{}{}", columns.empty() ? "" : ", ", quote(column.name));
  }
  std::ranges::sort(lowerNames);
  if (const auto duplicate = std::ranges::adjacent_find(lowerNames);
      duplicate != lowerNames.end()) {
    throw std::invalid_argument(
        fmt::format(
            "Table {} can't have two columns named {}: SQL compares names "
            "ignoring case",
            table.getName(),
            *duplicate));
  }
  return fmt::format("CREATE TABLE x({})", columns);
}

SqlValue getColumnValue(sqlite3_stmt* statement, int column) {
  switch (sqlite3_column_type(statement, column)) {
    case SQLITE_NULL:
      return {};
    case SQLITE_INTEGER:
      return static_cast<std::int64_t>(sqlite3_column_int64(statement, column));
    case SQLITE_FLOAT:
      return sqlite3_column_double(statement, column);
    case SQLITE_TEXT: {
      // sqlite3_column_bytes must follow sqlite3_column_text.
      const auto* text = sqlite3_column_text(statement, column);
      return std::string_view(
          reinterpret_cast<const char*>(text),
          sqlite3_column_bytes(statement, column));
    }
    default:
      throw std::runtime_error(
          fmt::format(
              "SQL queries can't return binary values, as column {} of this "
              "query does:\n{}",
              column,
              sqlite3_sql(statement)));
  }
}

void checkConfig(sqlite3* connection, int result, std::string_view option) {
  if (result != SQLITE_OK) {
    throw std::runtime_error(
        fmt::format(
            "Failed to set SQLite option {}: {}",
            option,
            sqlite3_errmsg(connection)));
  }
}

} // namespace

struct SqlDatabase::Impl {
  CallbackState state;
  std::vector<std::unique_ptr<SqlTable>> tables;
  std::vector<std::unique_ptr<Module>> modules;
  // Last, so that it closes before what its callbacks use goes away.
  std::unique_ptr<sqlite3, CloseConnection> connection;
};

struct SqlQuery::Impl {
  std::unique_ptr<sqlite3_stmt, FinalizeStatement> statement;
  std::vector<std::string> parameters;
  std::vector<SqlValue> row;
  // Whether the run under way has returned its last row.
  bool finished = false;
};

SqlDatabase::SqlDatabase() : impl_(std::make_unique<Impl>()) {
  sqlite3* connection = nullptr;
  const int result = sqlite3_open_v2(
      ":memory:",
      &connection,
      SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX,
      /*zVfs=*/nullptr);
  if (connection == nullptr) {
    throw std::runtime_error(
        fmt::format(
            "Failed to open an in-memory SQLite database: {}",
            sqlite3_errstr(result)));
  }
  impl_->connection.reset(connection);
  if (result != SQLITE_OK) {
    throw std::runtime_error(
        fmt::format(
            "Failed to open an in-memory SQLite database: {}",
            sqlite3_errmsg(connection)));
  }
  checkConfig(
      connection,
      sqlite3_db_config(connection, SQLITE_DBCONFIG_DEFENSIVE, 1, nullptr),
      "SQLITE_DBCONFIG_DEFENSIVE");
#ifdef SQLITE_DBCONFIG_DQS_DML
  // Double-quoted strings are always identifiers, so that a misspelled
  // "column" is an error rather than a string.
  checkConfig(
      connection,
      sqlite3_db_config(connection, SQLITE_DBCONFIG_DQS_DML, 0, nullptr),
      "SQLITE_DBCONFIG_DQS_DML");
  checkConfig(
      connection,
      sqlite3_db_config(connection, SQLITE_DBCONFIG_DQS_DDL, 0, nullptr),
      "SQLITE_DBCONFIG_DQS_DDL");
#endif
  checkConfig(
      connection,
      sqlite3_set_authorizer(connection, authorizeReadsOnly, &impl_->state),
      "authorizer");
}

SqlDatabase::~SqlDatabase() = default;

void SqlDatabase::addTable(std::unique_ptr<SqlTable> table) {
  for (const auto& existing : impl_->tables) {
    if (std::ranges::equal(
            existing->getName(),
            table->getName(),
            folly::AsciiCaseInsensitive{})) {
      throw std::invalid_argument(
          fmt::format(
              "The database already has a table named {}", table->getName()));
    }
  }
  auto module = std::make_unique<Module>(Module{
      .state = &impl_->state,
      .table = table.get(),
      .createTableSql = makeCreateTableSql(*table),
  });
  if (sqlite3_create_module_v2(
          impl_->connection.get(),
          std::string(table->getName()).c_str(),
          &kModule,
          module.get(),
          /*xDestroy=*/nullptr) != SQLITE_OK) {
    throw std::runtime_error(
        fmt::format(
            "Failed to add table {}: {}",
            table->getName(),
            sqlite3_errmsg(impl_->connection.get())));
  }
  impl_->modules.push_back(std::move(module));
  impl_->tables.push_back(std::move(table));
}

SqlQuery SqlDatabase::prepare(std::string_view sql) {
  sqlite3* connection = impl_->connection.get();
  sqlite3_stmt* statement = nullptr;
  const char* tail = nullptr;
  const int result = sqlite3_prepare_v2(
      connection, sql.data(), static_cast<int>(sql.size()), &statement, &tail);
  if (result != SQLITE_OK) {
    throw std::invalid_argument(
        fmt::format("Invalid SQL: {}\n{}", sqlite3_errmsg(connection), sql));
  }
  if (statement == nullptr) {
    throw std::invalid_argument(
        fmt::format("The SQL holds no statement: '{}'", sql));
  }
  auto query = std::make_unique<SqlQuery::Impl>();
  query->statement.reset(statement);

  // Preparing the rest yields no statement when it holds only whitespace and
  // comments.
  if (tail != nullptr && tail != sql.data() + sql.size()) {
    sqlite3_stmt* next = nullptr;
    const int nextResult = sqlite3_prepare_v2(
        connection,
        tail,
        static_cast<int>(sql.data() + sql.size() - tail),
        &next,
        /*pzTail=*/nullptr);
    if (next != nullptr) {
      sqlite3_finalize(next);
    }
    if (nextResult != SQLITE_OK || next != nullptr) {
      throw std::invalid_argument(
          fmt::format("The SQL must hold a single statement:\n{}", sql));
    }
  }
  // The authorizer misses statements such as VACUUM.
  if (sqlite3_stmt_readonly(statement) == 0) {
    throw std::invalid_argument(
        fmt::format("The SQL must only read:\n{}", sql));
  }

  const int parameterCount = sqlite3_bind_parameter_count(statement);
  query->parameters.reserve(parameterCount);
  for (int index = 1; index <= parameterCount; ++index) {
    // A nameless parameter (?) has no name, and numbered ones (?2) can leave
    // nameless gaps.
    const char* parameter = sqlite3_bind_parameter_name(statement, index);
    if (parameter == nullptr || parameter[0] == '?') {
      throw std::invalid_argument(
          fmt::format(
              "SQL parameters must be named, as in :name, not ? or ?1:\n{}",
              sql));
    }
    query->parameters.emplace_back(parameter);
  }
  return SqlQuery(std::move(query));
}

void SqlDatabase::buildIndexes() {
  for (auto& module : impl_->modules) {
    for (auto& request : module->indexes) {
      if (request.index == nullptr) {
        request.index =
            std::make_unique<SqlHashIndex>(*module->table, request.columns);
      }
    }
  }
}

void SqlDatabase::update(const MoveSet& moves) {
  for (auto& module : impl_->modules) {
    if (module->indexes.empty()) {
      continue;
    }
    const auto rows = module->table->getChangedRows(moves);
    for (auto& candidate : module->indexes) {
      if (candidate.index != nullptr) {
        candidate.index->update(rows);
      }
    }
  }
}

SqlQuery::SqlQuery(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}

SqlQuery::SqlQuery(SqlQuery&& other) noexcept = default;

SqlQuery& SqlQuery::operator=(SqlQuery&& other) noexcept = default;

SqlQuery::~SqlQuery() = default;

const std::vector<std::string>& SqlQuery::getParameters() const {
  return impl_->parameters;
}

std::size_t SqlQuery::getColumnCount() const {
  return static_cast<std::size_t>(sqlite3_column_count(impl_->statement.get()));
}

void SqlQuery::setParameter(std::string_view name, SqlValue value) {
  // SQLite can't set a parameter in the middle of a run.
  reset();
  sqlite3_stmt* statement = impl_->statement.get();
  const int index =
      sqlite3_bind_parameter_index(statement, std::string(name).c_str());
  if (index == 0) {
    return;
  }
  const int result = std::visit(
      folly::overload(
          [&](std::monostate) { return sqlite3_bind_null(statement, index); },
          [&](std::int64_t integer) {
            return sqlite3_bind_int64(statement, index, integer);
          },
          [&](double real) {
            return sqlite3_bind_double(statement, index, real);
          },
          [&](std::string_view text) {
            return sqlite3_bind_text(
                statement,
                index,
                getTextData(text),
                static_cast<int>(text.size()),
                SQLITE_TRANSIENT);
          }),
      value);
  if (result != SQLITE_OK) {
    throw std::runtime_error(
        fmt::format(
            "Failed to set SQL parameter {}: {}",
            name,
            sqlite3_errmsg(sqlite3_db_handle(statement))));
  }
}

bool SqlQuery::nextRow(
    folly::FunctionRef<void(std::span<const SqlValue>)> onRow) {
  if (impl_->finished) {
    return false;
  }
  sqlite3_stmt* statement = impl_->statement.get();
  // A failed run ends, so that the next one starts over.
  SCOPE_FAIL {
    sqlite3_reset(statement);
  };
  const int result = sqlite3_step(statement);
  if (result == SQLITE_DONE) {
    sqlite3_reset(statement);
    impl_->finished = true;
    return false;
  }
  if (result != SQLITE_ROW) {
    throw std::runtime_error(
        fmt::format(
            "SQL query failed: {}\n{}",
            sqlite3_errmsg(sqlite3_db_handle(statement)),
            sqlite3_sql(statement)));
  }
  const int columnCount = sqlite3_column_count(statement);
  auto& row = impl_->row;
  row.clear();
  for (int column = 0; column < columnCount; ++column) {
    row.push_back(getColumnValue(statement, column));
  }
  onRow(row);
  return true;
}

void SqlQuery::reset() {
  sqlite3_reset(impl_->statement.get());
  impl_->finished = false;
}

void SqlQuery::forEachRow(
    folly::FunctionRef<void(std::span<const SqlValue>)> onRow) {
  reset();
  SCOPE_EXIT {
    reset();
  };
  while (nextRow(onRow)) {
  }
}

} // namespace facebook::rebalancer
