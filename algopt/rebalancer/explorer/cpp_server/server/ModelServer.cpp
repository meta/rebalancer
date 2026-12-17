#include "rebalancer/explorer/cpp_server/server/ModelServer.h"

#include "algopt/rebalancer/algopt_common/Timer.h"
#include "algopt/rebalancer/algopt_common/Utils.h"
#include "algopt/rebalancer/entities/Identifiers.h"
#include "algopt/rebalancer/interface/serialization/Serializer.h"
#include "algopt/rebalancer/interface/thrift/gen-cpp2/Types_types.h"
#include "algopt/rebalancer/solver/expressions/PropertiesHelper.h"
#include "algopt/rebalancer/solver/moves/MoveSet.h"
#include "algopt/rebalancer/solver/utils/Context.h"
#include "algopt/rebalancer/solver/utils/MovesSummaryHelper.h"
#include "rebalancer/explorer/cpp_server/lib/FilterModel.h"
#include "rebalancer/explorer/cpp_server/lib/GroupModel.h"
#include "rebalancer/explorer/cpp_server/lib/LoadModel.h"
#include "rebalancer/explorer/cpp_server/lib/MetricsTabulator.h"
#include "rebalancer/explorer/cpp_server/server/LocalSearchStages.h"
#include "rebalancer/explorer/if/gen-cpp2/explorer_types.h"

#include <fmt/core.h>
#include <folly/container/irange.h>
#include <folly/coro/BlockingWait.h>
#include <folly/futures/Future.h>
#include <thrift/lib/cpp/util/EnumUtils.h>

#ifndef REBALANCER_OSS_BUILD
#include "algopt/rebalancer/common/UuidGenerator.h"
#include "algopt/rebalancer/interface/fb/Manifold.h"
#include "rebalancer/explorer/cpp_server/lib/fb/PrestoUtils.h"
#endif

#include <algorithm>
#include <iterator>
#include <optional>
#include <stack>
#include <stdexcept>
#include <string>
#include <tuple>
#include <vector>

namespace facebook::rebalancer::explorer {

using namespace facebook::rebalancer::entities;

namespace {
// Constants for exportTable
const static std::string kPrestoNamespace = "infrastructure";
constexpr static int kRetentionDays = 3;
constexpr static std::string_view kDeltaSymbol = "\u0394";
constexpr static double kMaxSecsToComputeChangeInObjectives = 60.0;
const static std::string kObjectCountColDesc =
    "Value in row-i is the number of objects of the corresponding group in row-i that moved from source to destination";
const static std::string kStageIdColDesc =
    "Value w.r.t. a moveSet is the local search stage during which the moveSet was applied";
const static std::string kCycleIdColDesc =
    "Value w.r.t. a moveSet is the local search cycle during which the moveSet was applied";
const static std::string kObjectiveColDesc =
    "Value w.r.t. moveSet i is the change in value of this objective as a result of applying moveSet i";
const static std::string kMoveSetColDesc =
    "MoveSet i is the set of moves applied together during the i-th step of local search.";
const static std::string kPenaltyOnlyColDesc =
    "Whether moveSet i changes only separated local-search penalties: every objective is unchanged and at least one penalty changes. Local search takes such moveSets to escape a local optimum.";

enum class VisitPhase { ENTER, EXIT };

struct ExpressionVisit {
  const Expression* expression;
  VisitPhase phase;
};

using ExpressionId = int64_t;

struct SearchEntityIds {
  std::optional<ContainerId> containerId;
  std::optional<ObjectId> objectId;
};

struct TreeSearchResult {
  bool entityFound;
  Set<ExpressionId> matchingChildIds;
};

SearchEntityIds resolveEntityIds(
    const std::string& query,
    const Universe& universe) {
  SearchEntityIds result;
  try {
    result.containerId = universe.getContainerId(query);
  } catch (const std::out_of_range&) {
  }
  try {
    result.objectId = universe.getObjectId(query);
  } catch (const std::out_of_range&) {
  }
  return result;
}

bool referencesAnyEntity(
    const Expression* expression,
    const SearchEntityIds& entityIds) {
  return (entityIds.containerId.has_value() &&
          expression->references(*entityIds.containerId)) ||
      (entityIds.objectId.has_value() &&
       expression->references(*entityIds.objectId));
}

TreeSearchResult findMatchingChildren(
    const Expression* root,
    const std::string& query,
    const Universe& universe) {
  const auto entityIds = resolveEntityIds(query, universe);
  TreeSearchResult result{
      .entityFound =
          entityIds.containerId.has_value() || entityIds.objectId.has_value(),
      .matchingChildIds = {}};
  if (!result.entityFound) {
    return result;
  }

  // O(V + E) time and memory for the requested subgraph which is a DAG.
  Map<const Expression*, bool> exprToMatches;
  std::stack<ExpressionVisit> toVisit;
  for (const auto& child : root->children()) {
    toVisit.push({child.get(), VisitPhase::ENTER});
  }

  while (!toVisit.empty()) {
    const auto [expression, phase] = toVisit.top();
    toVisit.pop();
    if (exprToMatches.contains(expression)) {
      continue;
    }

    switch (phase) {
      case VisitPhase::ENTER: {
        if (referencesAnyEntity(expression, entityIds)) {
          exprToMatches.emplace(expression, true);
          break;
        }

        // Visit children before propagating their matches to this expression.
        toVisit.push({expression, VisitPhase::EXIT});
        for (const auto& child : expression->children()) {
          toVisit.push({child.get(), VisitPhase::ENTER});
        }

        break;
      }
      case VisitPhase::EXIT: {
        const auto& children = expression->children();
        exprToMatches.emplace(
            expression,
            std::any_of(
                children.begin(),
                children.end(),
                [&exprToMatches](const auto& child) {
                  return exprToMatches.at(child.get());
                }));

        break;
      }
    }
  }

  for (const auto& child : root->children()) {
    if (exprToMatches.at(child.get())) {
      result.matchingChildIds.insert(child->getId());
    }
  }
  return result;
}
} // namespace

ModelServer::ModelServer(interface::Bundle&& bundle)
    : ModelServer(LoadModel::buildData(std::move(bundle))) {}

ModelServer::ModelServer(ExplorerModel&& explorerModel)
    : problemSpec_(std::move(explorerModel.problemSpec)),
      universe_(std::move(explorerModel.universe)),
      initialAssignment_(explorerModel.materialized->updatedInitialAssignment),
      finalAssignment_(std::move(explorerModel.finalAssignment)),
      equivalenceSetsData_(std::move(explorerModel.equivalenceSetsData)),
      solution_(std::move(explorerModel.solution)),
      materialized_(std::move(explorerModel.materialized)),
      dynamicDimensionNames_(std::move(explorerModel.dynamicDimensionNames)),
      problem_(std::move(explorerModel.problem)),
      solverSpec_(problemSpec_.strategy()->solvers()->at(0)),
      executor_(std::move(explorerModel.executor)),
      tableStore_(std::move(explorerModel.tableStore)) {
  if (materialized_->metrics) {
    // Build the metricCollectionNameToType_ map synchronously (cheap — just
    // iterates available collections). The expensive fullApply is deferred
    // to async below.
    for (auto& [type, collection] :
         materialized_->metrics->getAvailableCollections()) {
      auto enumName = apache::thrift::util::enumNameSafe(type);
      std::transform(
          enumName.begin(), enumName.end(), enumName.begin(), [](char c) {
            return (c == '_') ? ' ' : std::tolower(c);
          });
      metricCollectionNameToType_.emplace(std::move(enumName), type);
    }
  }
  for (auto partitionId : universe_->getPartitionIds()) {
    partitionNames_.insert(universe_->getEntityName(partitionId));
  }

  // Add equivalence set partition name to partitionNames_; useful to treat
  // equivalence sets as a partition for groupBy kind of operations
  partitionNames_.insert(equivalenceSetsData_->partitionName);

  initExpressionIdToPtr();

  startMetricsAndObjectiveInitAsync();
}

ModelServer::~ModelServer() {
  try {
    waitForMetricsAndObjectiveInit();
  } catch (const std::exception& e) {
    XLOG(ERR) << "Exception in waitForMetricsAndObjectiveInit: " << e.what();
  }
}

void ModelServer::initObjectiveNameToExpr() {
  for (const auto& [constraintId, expr] : materialized_->softConstraints) {
    if (!expr) {
      continue;
    }
    objectiveNameToExpr_.emplace(universe_->getEntityName(constraintId), expr);
    tupleObjectives_.push_back(
        {.tupleIndex = static_cast<int32_t>(universe_->getConstraints()
                                                .getConstraint(constraintId)
                                                .getTupleIndex()),
         .name = universe_->getEntityName(constraintId)});
  }
  for (const auto& [goalId, expr] : materialized_->userGoals) {
    if (!expr) {
      continue;
    }
    objectiveNameToExpr_.emplace(universe_->getEntityName(goalId), expr);
    tupleObjectives_.push_back(
        {.tupleIndex = static_cast<int32_t>(
             universe_->getGoals().getGoal(goalId).getTupleIndex()),
         .name = universe_->getEntityName(goalId)});
  }
  std::sort(
      tupleObjectives_.begin(),
      tupleObjectives_.end(),
      [](const auto& a, const auto& b) {
        return std::tie(a.tupleIndex, a.name) < std::tie(b.tupleIndex, b.name);
      });
  // Separated local-search penalties are listed under the same names that
  // MovesSummary uses for their changes.
  const auto addPenaltyObjective =
      [this](const std::string& objectiveName, const ExprPtr& expr) {
        if (!expr) {
          return;
        }
        auto penaltyName =
            MovesSummaryHelper::penaltyObjectiveName(objectiveName);
        penaltyObjectiveNames_.insert(penaltyName);
        objectiveNameToExpr_.emplace(std::move(penaltyName), expr);
      };
  for (const auto& [constraintId, expr] :
       materialized_->softConstraintPenalties) {
    addPenaltyObjective(universe_->getEntityName(constraintId), expr);
  }
  for (const auto& [goalId, expr] : materialized_->userPenalties) {
    addPenaltyObjective(universe_->getEntityName(goalId), expr);
  }

  const auto& moveStatsSpec = *problemSpec_.moveStatsSpec();
  const auto moveStatsEnabled =
      *moveStatsSpec.trackContainers() || *moveStatsSpec.trackObjects();
  const auto allObjChangesRecorded =
      *moveStatsSpec.showAllChangedObjectivesInMovesSummary();
  if (moveStatsEnabled && allObjChangesRecorded) {
    allObjChangesInMovesSummary_ = true;
    canDisplayObjChangesInMoveSetsTable_ = true;
  } else if (auto values = computeObjectiveToValuePerMoveSet()) {
    objectiveToValuePerMoveSet_.emplace(std::move(*values));
    canDisplayObjChangesInMoveSetsTable_ = true;
  }

  // check if problem only has single moves (i.e., all moveSets are of size 1)
  if (solution_ && solution_->movesSummary()) {
    const auto& moveSets = *solution_->movesSummary();
    for (const auto& moveSet : moveSets) {
      if (moveSet.moves()->size() > 1) {
        problemOnlyHasSingleMoves_ = false;
        break;
      }
    }
  }
}

std::optional<folly::F14FastMap<std::string, std::vector<double>>>
ModelServer::computeObjectiveToValuePerMoveSet() const {
  if (!solution_ || !solution_->movesSummary()) {
    return std::nullopt;
  }
  // If per move-set objective changes were not pre-computed
  // we compute them by "simulating" applying of moves in the same
  // order and recording the improvements.
  const algopt::Timer timer(true);
  const auto& moveSets = *solution_->movesSummary();

  // 1. make an orchestrator with just the objective exprs
  std::vector<Expression*> objExprs;
  objExprs.reserve(objectiveNameToExpr_.size());
  std::transform(
      objectiveNameToExpr_.begin(),
      objectiveNameToExpr_.end(),
      std::back_inserter(objExprs),
      [](const auto& nameExprPair) { return nameExprPair.second.get(); });

  const auto objectCount = universe_->getNumObjects();
  const auto containerCount =
      universe_->getContainers().getContainerIds().size();
  Orchestrator orchestrator;
  orchestrator.init(
      std::move(objExprs),
      AffectedByChangeDecisionData(
          static_cast<int>(objectCount), static_cast<int>(containerCount)));

  // 2. apply all the moves and collect result
  folly::F14FastMap<std::string, std::vector<double>>
      objectiveToValuePerMoveSet;
  // One entry per objective, also for a run without move sets.
  for (const auto& objective :
       objectiveNameToExpr_ | std::ranges::views::keys) {
    objectiveToValuePerMoveSet[objective].reserve(moveSets.size());
  }
  auto assignment = folly::copy(initialAssignment_);
  for (const auto& moveSet : moveSets) {
    // if there are a lot of moves, it takes too much time to apply them and
    // record the change in objectives; in such cases, skip. Explorer will show
    // a warning saying seeing change in objectives is not supported for the
    // problem
    // TODO: add a way to clone the expression graph so that we can set up this
    // function as an async process and let it keep running in the background
    if (timer.getSeconds() > kMaxSecsToComputeChangeInObjectives) {
      XLOGF(
          INFO,
          "Could not finish computing change in objectives w.r.t. moveSets within {}s; skipping",
          kMaxSecsToComputeChangeInObjectives);
      return std::nullopt;
    }

    ChangeSet changeSet;
    for (const auto& move : *moveSet.moves()) {
      const auto objId = universe_->getObjectId(*move.object());
      const auto srcContainerId =
          universe_->getContainerId(*move.srcContainer());
      const auto dstContainerId =
          universe_->getContainerId(*move.dstContainer());
      changeSet.insert(Change(objId, srcContainerId, -1));
      changeSet.insert(Change(objId, dstContainerId, +1));

      assignment.moveTo(objId, dstContainerId);
    }

    Context context;
    context.changes() = std::move(changeSet);
    orchestrator.apply(context, assignment);
    for (const auto& [objective, expr] : objectiveNameToExpr_) {
      objectiveToValuePerMoveSet[objective].emplace_back(expr->value);
    }
  }

  // 3. make sure to apply all the exprs with the initial assignment
  ChangeSet reverseChangeSet;
  for (const auto& [object, initialContainer] :
       initialAssignment_.getObjectToContainerMap()) {
    const auto finalContainer = assignment.getContainer(object);
    if (finalContainer != initialContainer) {
      reverseChangeSet.insert(Change(object, finalContainer, -1));
      reverseChangeSet.insert(Change(object, initialContainer, +1));

      assignment.moveTo(object, initialContainer);
    }
  }

  Context reverseContext;
  reverseContext.changes() = std::move(reverseChangeSet);
  orchestrator.apply(reverseContext, assignment);

  XLOGF(
      INFO,
      "time to compute change in objectives w.r.t. {} moves: {}",
      moveSets.size(),
      timer.getSeconds());
  return objectiveToValuePerMoveSet;
}

rebalancer::Assignment ModelServer::getInitialAssignment() const {
  return initialAssignment_;
}

double ModelServer::getChangeInObjective(
    const std::string& objectiveName,
    const size_t moveSetIndex) const {
  waitForMetricsAndObjectiveInit();
  if (!solution_ || !solution_->movesSummary()) {
    throw std::runtime_error(
        "Unexpected call to getChangeInObjective() when solution or movesSummary is unset");
  }
  if (allObjChangesInMovesSummary_) {
    const auto& moveSet = solution_->movesSummary()->at(moveSetIndex);
    const auto valuePtr = folly::get_ptr(*moveSet.objectives(), objectiveName);
    // change() recorded in moveSummary is (oldValue - newValue) and hence we
    // use -1 below
    return valuePtr ? -1 * valuePtr->change().value() : 0.0;
  } else if (objectiveToValuePerMoveSet_) {
    const auto& valuePerMoveSet =
        objectiveToValuePerMoveSet_->at(objectiveName);
    const auto newValue = valuePerMoveSet.at(moveSetIndex);
    const auto oldValue = (moveSetIndex >= 1)
        ? valuePerMoveSet.at(moveSetIndex - 1)
        : objectiveNameToExpr_.at(objectiveName)->value; // initial value
    return newValue - oldValue;
  } else {
    throw std::runtime_error(
        "Unexpected call to getObjectiveChange when allObjChangesInMovesSummary_ = false and objectiveToValuePerMoveSet_ is empty");
  }
}

bool ModelServer::isPenaltyOnlyMoveSet(const size_t moveSetIndex) const {
  const auto& precision = universe_->getPrecision();
  bool penaltyChanged = false;
  for (const auto& objectiveName :
       objectiveNameToExpr_ | std::ranges::views::keys) {
    if (precision.isZero(getChangeInObjective(objectiveName, moveSetIndex))) {
      continue;
    }
    if (!penaltyObjectiveNames_.contains(objectiveName)) {
      return false;
    }
    penaltyChanged = true;
  }
  return penaltyChanged;
}

static Result prepareResult(const Table& table, size_t totalRows) {
  /* Prepare Result object from filtered row IDs and table data. */
  const auto& columns = table.getColumnData();
  std::vector<ColumnDescription> columnDescriptions;
  std::transform(
      columns.begin(),
      columns.end(),
      std::back_inserter(columnDescriptions),
      [](auto column) {
        ColumnDescription description;
        description.name() = column->getColumnName();
        description.type() = column->getColumnType();
        description.primaryKey() = column->isPrimaryKey();
        description.description() = column->getDescription();
        return description;
      });

  std::vector<RowData> rows;
  for (const auto rowId : table.getRowIds()) {
    std::vector<CellData> cells;
    for (const auto& column : columns) {
      CellData cellData;
      if (column->isString()) {
        cellData.stringValue() = column->getStrView(rowId);
      } else {
        cellData.doubleValue() = column->getDouble(rowId);
      }
      cells.push_back(std::move(cellData));
    }

    RowData rowData;
    rowData.cells() = std::move(cells);
    rows.push_back(std::move(rowData));
  }
  Result result;
  result.columns() = std::move(columnDescriptions);
  result.totalCount() = totalRows;
  result.rows() = std::move(rows);
  return result;
}

namespace {

struct PageRange {
  std::size_t begin;
  std::size_t end;
};

PageRange getPageRange(const Page& page, const std::size_t rowCount) {
  const auto offset = *page.offset();
  const auto limit = *page.limit();
  if (offset < 0 || limit < 0) {
    throw std::runtime_error("Page offset and limit must be non-negative");
  }

  const auto begin = std::min(static_cast<std::size_t>(offset), rowCount);
  const auto end = std::min(begin + static_cast<std::size_t>(limit), rowCount);
  return {.begin = begin, .end = end};
}

} // namespace

static Table applyOrder(
    const Order& order,
    const std::optional<PageRange>& pageRange,
    Table table) {
  auto rowIds = table.getRowIds();
  const auto& orderColumns = *order.columns();
  if (orderColumns.size() > 1) {
    throw std::runtime_error("Ordering for multiple columns is not supported");
  }
  const auto& orderRequest = orderColumns.at(0);
  const auto& orderTableColumn =
      Utils::fetchColumn(table.getColumnData(), *orderRequest.name());
  const auto& orderDirection = *orderRequest.direction();

  const auto sortRows = [&](const auto getValue) {
    const auto compareRows = [orderDirection, &getValue](
                                 RowId rowId1, RowId rowId2) {
      const auto value1 = getValue(rowId1);
      const auto value2 = getValue(rowId2);
      return orderDirection == OrderDirection::ASCENDING ? value1 < value2
                                                         : value1 > value2;
    };
    if (!pageRange) {
      std::sort(rowIds.begin(), rowIds.end(), compareRows);
      return;
    }

    const auto [beginIndex, endIndex] = *pageRange;
    if (beginIndex == endIndex) {
      return;
    }
    const auto begin = rowIds.begin() + beginIndex;
    const auto end = rowIds.begin() + endIndex;
    if (begin != rowIds.begin()) {
      std::nth_element(rowIds.begin(), begin, rowIds.end(), compareRows);
    }
    if (end != rowIds.end()) {
      std::nth_element(begin, end, rowIds.end(), compareRows);
    }
    std::sort(begin, end, compareRows);
  };
  if (orderTableColumn.isNumeric()) {
    sortRows(
        [&](const RowId rowId) { return orderTableColumn.getDouble(rowId); });
  } else {
    sortRows(
        [&](const RowId rowId) { return orderTableColumn.getStrView(rowId); });
  }
  table.updateRowIds(std::move(rowIds));
  return table;
}

static Table applyPagination(const PageRange& pageRange, Table table) {
  /* Apply pagination. */
  const auto& rowIds = table.getRowIds();
  std::vector<RowId> newRowIds(
      rowIds.begin() + pageRange.begin, rowIds.begin() + pageRange.end);
  table.updateRowIds(std::move(newRowIds));
  return table;
}

Result ModelServer::processQueryOnTable(
    const Query& query,
    explorer::Table table) {
  if (query.filter() && !query.filter()->rules()->empty()) {
    table = FilterModel::applyFilter(*query.filter(), std::move(table));
  }

  if (query.group()) {
    table = GroupModel::applyGroup(*query.group(), table);
  }

  std::optional<PageRange> pageRange;
  if (query.page()) {
    pageRange = getPageRange(*query.page(), table.getRowIds().size());
  }

  if (query.order()) {
    table = applyOrder(*query.order(), pageRange, std::move(table));
  }

  const auto totalRows = table.getRowIds().size();
  if (pageRange) {
    table = applyPagination(*pageRange, std::move(table));
  }

  return prepareResult(table, totalRows);
}

folly::coro::Task<Result> ModelServer::getData(const Query& query) const {
  const auto& entity = *query.entity();
  const auto& table = co_await tableStore_.get(entity);
  co_return processQueryOnTable(query, table);
}

static std::string convertToLower(std::string request) {
  std::for_each(
      request.begin(), request.end(), [](char& c) { c = ::tolower(c); });
  return request;
}

folly::coro::Task<TypeaheadResponse> ModelServer::getTypeahead(
    const TypeaheadRequest& request) const {
  const auto& query = convertToLower(*request.query());
  std::vector<std::string> matchingRows;
  const auto addToMatchingRows = [&matchingRows, &query](const auto& rowName) {
    if (convertToLower(rowName).rfind(query, 0) == 0) {
      matchingRows.push_back(rowName);
    }
  };

  const auto& entity = *request.entity();
  if (const auto* table = co_await tableStore_.tryGet(entity)) {
    const auto pk = table->getOnlyPrimaryKeyColumn();
    for (auto rowId : table->getRowIds()) {
      addToMatchingRows(pk->toString(rowId));
    }
  } else if (partitionNames_.contains(entity)) {
    // check if it is equivalence set partition
    if (entity == equivalenceSetsData_->partitionName) {
      for (const auto& groupName : equivalenceSetsData_->groupNames) {
        addToMatchingRows(groupName);
      }
    } else {
      auto partitionId = universe_->getPartitionId(entity);
      for (auto groupId : universe_->getPartition(partitionId).getGroupIds()) {
        addToMatchingRows(universe_->getEntityName(groupId));
      }
    }
  } else {
    throw std::runtime_error(
        fmt::format("Unknown entity {} for getTypeahead", entity));
  }

  std::sort(matchingRows.begin(), matchingRows.end());

  auto limit = std::min(*request.limit(), int(matchingRows.size()));
  TypeaheadResponse response;
  response.matches() = std::vector<std::string>(
      std::make_move_iterator(matchingRows.begin()),
      std::make_move_iterator(matchingRows.begin() + limit));
  co_return response;
}

ProblemMetadata ModelServer::getProblemMetadata() const {
  waitForMetricsAndObjectiveInit();
  std::vector<std::string> scopeNames;
  for (auto scopeId : universe_->getScopeIds()) {
    const auto& scopeName = universe_->getEntityName(scopeId);
    if (scopeName == universe_->getContainerTypeName()) {
      continue;
    }
    scopeNames.push_back(universe_->getEntityName(scopeId));
  }

  std::sort(scopeNames.begin(), scopeNames.end());

  auto& objectName = universe_->getObjectTypeName();
  ProblemMetadata metadata;
  metadata.objectName() = objectName;
  metadata.containerName() = universe_->getContainerTypeName();
  metadata.scopeNames() = std::move(scopeNames);
  metadata.dynamicDimensionNames() = dynamicDimensionNames_;
  metadata.variableName() = objectName;
  metadata.hasFinalAssignment() = !finalAssignment_.empty();
  metadata.runId() = *problemSpec_.runId();
  metadata.partitionNames().value().assign(
      partitionNames_.begin(), partitionNames_.end());
  if (auto movesSummary = solution_->movesSummary();
      movesSummary && movesSummary->size() > 0) {
    metadata.hasIntermediateAssignment() = true;
    metadata.numSteps() = movesSummary->size();
  } else {
    metadata.hasIntermediateAssignment() = false;
  }
  metadata.metricCollectionNames() = metricCollectionNameToType_ |
      std::ranges::views::keys | algopt::utils::to<std::vector>;
  metadata.objectiveNames() = objectiveNameToExpr_ | std::ranges::views::keys |
      std::views::filter([this](const std::string& name) {
                                return !penaltyObjectiveNames_.contains(name);
                              }) |
      algopt::utils::to<std::vector>;
  metadata.canDisplayObjChangesInMoveSetsTable() =
      canDisplayObjChangesInMoveSetsTable_;
  metadata.hasOnlySingleMoves() = problemOnlyHasSingleMoves_;

  metadata.serviceName() = *problemSpec_.service_();

  metadata.serviceScope() = *problemSpec_.scope();

  // Derive solver type string from solver spec
  switch (solverSpec_.getType()) {
    case SolverT::Type::optimalSolverSpec:
      metadata.solverType() = "Optimal";
      break;
    case SolverT::Type::optimalSubsetSolverSpec:
      metadata.solverType() = "OptimalSubsetSolver";
      break;
    case SolverT::Type::localSearchStageSolverSpec:
      metadata.solverType() = "LocalSearchStageSolver";
      break;
    case SolverT::Type::localSearchSolverSpec:
      metadata.solverType() = "LocalSearch";
      break;
    case SolverT::Type::rasHybridSolverSpec:
      metadata.solverType() = "RasHybrid";
      break;
    default:
      throw std::runtime_error(
          fmt::format(
              "Unknown solver type: {}",
              static_cast<int>(solverSpec_.getType())));
  }

  // Extract solver end reason from solution
  if (solution_ && !solution_->solverSummaries()->empty()) {
    const auto& lastSummary = solution_->solverSummaries()->back();
    metadata.solverEndReason() =
        apache::thrift::util::enumNameSafe(*lastSummary.endReason());
  }

  // Extract total runtime from solution
  if (solution_) {
    metadata.totalRuntime() = *solution_->problemProfile()->solveSec();
  }

  // Entity counts
  metadata.numObjects() = universe_->getNumObjects();
  metadata.numContainers() =
      std::ranges::distance(universe_->getContainers().getContainerIds());
  metadata.numDimensions() = universe_->getObjects().getDimensionCount();
  metadata.numScopes() = std::ranges::distance(universe_->getScopeIds());

  // Entity name fingerprints for cross-run compatibility checks.
  // Two runs with identical object/container names produce the same
  // fingerprint.
  const auto namesFingerprint = [&](const auto& ids) {
    auto names =
        ids | std::views::transform([&](auto id) -> const std::string& {
          return universe_->getEntityName(id);
        });
    return fmt::format(
        "{:016x}",
        folly::hash::commutative_hash_combine_range(
            names.begin(), names.end()));
  };
  metadata.objectNamesFingerprint() =
      namesFingerprint(universe_->getObjects().getObjectIds());
  metadata.containerNamesFingerprint() =
      namesFingerprint(universe_->getContainers().getContainerIds());

  return metadata;
}

entities::Map<entities::ObjectId, entities::ContainerId>
ModelServer::getObjectToContainer(const Assignment& assignment) const {
  entities::Map<entities::ObjectId, entities::ContainerId> objectToContainer;

  entities::Map<entities::ContainerId, std::vector<entities::ObjectId>>
      baseAssignment;
  switch (*assignment.base()) {
    case AssignmentBase::INITIAL:
      baseAssignment = materialized_->updatedInitialAssignment;
      break;
    case AssignmentBase::FINAL:
      baseAssignment = finalAssignment_;
      break;
    case AssignmentBase::INTERMEDIATE:
      baseAssignment = buildIntermediateAssignment(assignment);
      break;
  }

  for (auto& [baseContainerId, objectIds] : baseAssignment) {
    for (auto objectId : objectIds) {
      auto& objectName = universe_->getEntityName(objectId);
      auto overrideContainerName =
          folly::get_ptr(*assignment.variableToContainerOverride(), objectName);
      auto desiredContainerId = overrideContainerName == nullptr
          ? baseContainerId
          : universe_->getContainerId(*overrideContainerName);
      objectToContainer.emplace(objectId, desiredContainerId);
    }
  }

  return objectToContainer;
}

entities::Map<entities::ContainerId, std::vector<entities::ObjectId>>
ModelServer::buildIntermediateAssignment(const Assignment& assignment) const {
  if (!assignment.searchStep()) {
    throw std::runtime_error("Intermediate assignment needs a search step");
  }
  const int64_t searchStep = *assignment.searchStep();
  if (!solution_) {
    throw std::runtime_error("No AssignmentSolution");
  }
  if (!(solution_->movesSummary())) {
    throw std::runtime_error("No movesSummary in AssignmentSolution");
  }
  auto& movesSummary = *solution_->movesSummary();
  if (searchStep > static_cast<int64_t>(movesSummary.size())) {
    throw std::runtime_error(
        fmt::format(
            "searchStep must be less or equal than the number of moves ({})",
            movesSummary.size()));
  }

  auto intermediateAssignment = materialized_->updatedInitialAssignment;
  for (int64_t i = 0; i < searchStep; i++) {
    auto step = movesSummary.at(i);
    for (const auto& move : *step.moves()) {
      auto object = universe_->getObjectId(*move.object());
      auto src = universe_->getContainerId(*move.srcContainer());
      auto dst = universe_->getContainerId(*move.dstContainer());
      auto& srcObjects = intermediateAssignment.at(src);
      for (auto it = srcObjects.begin(); it != srcObjects.end(); ++it) {
        if (*it == object) {
          srcObjects.erase(it);
          break;
        }
      }
      intermediateAssignment.at(dst).push_back(object);
    }
  }
  return intermediateAssignment;
}

ChangeSet ModelServer::getChangesFromInitial(
    const Assignment& assignment) const {
  auto objectToContainer = getObjectToContainer(assignment);

  MoveSet moves;
  for (auto& [initialContainerId, objectIds] :
       materialized_->updatedInitialAssignment) {
    for (auto objectId : objectIds) {
      auto desiredContainerId = objectToContainer.at(objectId);
      if (initialContainerId != desiredContainerId) {
        moves.insert(Move(objectId, initialContainerId, desiredContainerId));
      }
    }
  }

  return moves.getChangeSet();
}

MovesBetweenAssignmentsResponse ModelServer::getMovesBetweenAssignments(
    const MovesBetweenAssignmentsRequest& request) const {
  auto source = getObjectToContainer(*request.source());
  auto destination = getObjectToContainer(*request.destination());

  std::map<std::string, std::string> difference;
  for (auto& [objectId, dstContainerId] : destination) {
    auto srcContainerId = source.at(objectId);
    if (srcContainerId != dstContainerId) {
      difference.emplace(
          universe_->getEntityName(objectId),
          universe_->getEntityName(dstContainerId));
    }
  }

  MovesBetweenAssignmentsResponse response;
  response.variableToContainer() = std::move(difference);
  return response;
}

MoveSetsResponse ModelServer::getMoveSets(
    const MoveSetsRequest& request) const {
  waitForMetricsAndObjectiveInit();
  if (!solution_.has_value()) {
    throw std::runtime_error("No AssignmentSolution found");
  }
  if (!solution_->movesSummary().has_value()) {
    throw std::runtime_error("No movesSummary in AssignmentSolution");
  }

  const auto& movesSummary = *solution_->movesSummary();
  const auto& assignmentA = *request.assignmentA();
  const auto& assignmentB = *request.assignmentB();
  if (!assignmentA.variableToContainerOverride()->empty() ||
      !assignmentB.variableToContainerOverride()->empty()) {
    throw std::runtime_error(
        "Expected empty variableToContainerOverride in assignments");
  }

  const auto getMoveSetIndex =
      [&movesSummary](const Assignment& assignment) -> int64_t {
    switch (assignment.base().value()) {
      case AssignmentBase::INITIAL:
        return 0;
      case AssignmentBase::FINAL:
        return static_cast<int64_t>(movesSummary.size());
      case AssignmentBase::INTERMEDIATE:
        if (!assignment.searchStep().has_value()) {
          throw std::runtime_error(
              "Expected searchStep in assignment with base INTERMEDIATE");
        }
        return *assignment.searchStep();
    }
    throw std::runtime_error("Unexpected assignment base");
  };

  const auto startMoveSetIdx = getMoveSetIndex(assignmentA);
  const auto endMoveSetIdx = getMoveSetIndex(assignmentB);
  if (startMoveSetIdx < 0 || endMoveSetIdx < 0) {
    throw std::runtime_error(
        "startMoveSetIdx or endMoveSetIdx cannot be negative");
  }
  if (startMoveSetIdx > endMoveSetIdx) {
    throw std::runtime_error("startMoveSetIdx should be at most endMoveSetIdx");
  }

  if (endMoveSetIdx > static_cast<int64_t>(movesSummary.size())) {
    throw std::runtime_error(
        fmt::format(
            "endMoveSetIdx must be at most the number of moves ({})",
            movesSummary.size()));
  }
  auto objectiveNamesRef = request.objectiveNames();
  if (!canDisplayObjChangesInMoveSetsTable_ && objectiveNamesRef) {
    throw std::runtime_error(
        "Unexpected request to display change in Objectives when canDisplayObjChangesInMoveSetsTable is false");
  }

  const auto existsPartitionName = request.partitionName().has_value();
  auto scopeName = request.scopeName();
  const auto existsScopeName = scopeName.has_value();
  const bool hasStageId =
      solverSpec_.getType() == SolverT::Type::localSearchStageSolverSpec ||
      solverSpec_.getType() == SolverT::Type::rasHybridSolverSpec;
  const bool hasCycleId =
      solverSpec_.getType() != SolverT::Type::optimalSolverSpec &&
      solverSpec_.getType() != SolverT::Type::optimalSubsetSolverSpec &&
      std::any_of(movesSummary.begin(), movesSummary.end(), [](const auto& ms) {
        return ms.cycleId().has_value();
      });

  struct Row {
    std::size_t moveSetIndex;
    std::string groupOrObject;
    std::string source;
    std::string destination;
    int objectCount;
  };
  std::vector<Row> rows;

  const auto scopePtr = scopeName
      ? &universe_->getScope(universe_->getScopeId(*scopeName))
      : nullptr;
  for (auto moveSetIdx = startMoveSetIdx; moveSetIdx < endMoveSetIdx;
       ++moveSetIdx) {
    const auto& moveSet = movesSummary.at(moveSetIdx);
    folly::F14FastMap<std::tuple<std::string, std::string, std::string>, int>
        groupSrcDstToCount;
    for (const auto& move : *moveSet.moves()) {
      // use the partition name if it exists, otherwise use the object name
      auto groupName = existsPartitionName
          ? getGroupName(
                *move.object(),
                apache::thrift::can_throw(request.partitionName().value()))
          : folly::copy(*move.object());
      auto src = getScopeItemName(*move.srcContainer(), scopePtr);
      auto dst = getScopeItemName(*move.dstContainer(), scopePtr);
      auto key =
          std::make_tuple(std::move(groupName), std::move(src), std::move(dst));
      groupSrcDstToCount[std::move(key)]++;
    }
    for (const auto& [grpSrcDst, count] : groupSrcDstToCount) {
      const auto& [grpName, srcName, dstName] = grpSrcDst;
      rows.push_back(
          {.moveSetIndex = static_cast<std::size_t>(moveSetIdx),
           .groupOrObject = grpName,
           .source = srcName,
           .destination = dstName,
           .objectCount = count});
    }
  }

  TableBuilder tableBuilder(rows);
  tableBuilder.add(
      {.name = problemOnlyHasSingleMoves_ ? "Move #" : "MoveSet #",
       .type = ColumnType::IDENTIFIER,
       .isPrimaryKey = true,
       .description = kMoveSetColDesc},
      [](const Row& row) {
        // Display move-set indices starting at 1.
        return static_cast<double>(row.moveSetIndex + 1);
      });
  if (objectiveNamesRef) {
    // Keep objectives next to the MoveSet column so XDSPivotTable displays one
    // value per move set.
    for (const auto& objectiveName : *objectiveNamesRef) {
      tableBuilder.add(
          {.name = fmt::format("{} ({})", objectiveName, kDeltaSymbol),
           .type = ColumnType::DOUBLE,
           .description = kObjectiveColDesc},
          [this, objectiveName](const Row& row) {
            return getChangeInObjective(objectiveName, row.moveSetIndex);
          });
    }
  }
  if (canDisplayObjChangesInMoveSetsTable_ && !penaltyObjectiveNames_.empty()) {
    tableBuilder.add(
        {.name = "Penalty Only",
         .type = ColumnType::STRING,
         .description = kPenaltyOnlyColDesc,
         .excludeFromAggregation = true},
        [this](const Row& row) -> std::string {
          return isPenaltyOnlyMoveSet(row.moveSetIndex) ? "true" : "false";
        });
  }
  tableBuilder
      .add(
          {.name = existsPartitionName ? "Group" : "Object",
           .type = ColumnType::STRING,
           .isPrimaryKey = true},
          [](const Row& row) { return row.groupOrObject; })
      .add(
          {.name = existsScopeName ? "Source ScopeItem" : "Source Container",
           .type = ColumnType::STRING,
           .isPrimaryKey = true},
          [](const Row& row) { return row.source; })
      .add(
          {.name = existsScopeName ? "Destination ScopeItem"
                                   : "Destination Container",
           .type = ColumnType::STRING,
           .isPrimaryKey = true},
          [](const Row& row) { return row.destination; });
  if (existsPartitionName) {
    tableBuilder.add(
        {.name = "Object Count",
         .type = ColumnType::INTEGER,
         .isPrimaryKey = true,
         .description = kObjectCountColDesc},
        [](const Row& row) { return static_cast<double>(row.objectCount); });
  }
  // Use NaN for stage or cycle IDs omitted from old saved instances.
  if (hasStageId) {
    tableBuilder.add(
        {.name = "Stage Id",
         .type = ColumnType::INTEGER,
         .isPrimaryKey = true,
         .description = kStageIdColDesc,
         .excludeFromAggregation = true},
        [&movesSummary](const Row& row) {
          auto stageId = movesSummary.at(row.moveSetIndex).stageId();
          return stageId.has_value() ? static_cast<double>(*stageId)
                                     : std::numeric_limits<double>::quiet_NaN();
        });
  }
  if (hasCycleId) {
    tableBuilder.add(
        {.name = "Cycle Id",
         .type = ColumnType::INTEGER,
         .description = kCycleIdColDesc,
         .excludeFromAggregation = true},
        [&movesSummary](const Row& row) {
          auto cycleId = movesSummary.at(row.moveSetIndex).cycleId();
          return cycleId.has_value() ? static_cast<double>(*cycleId)
                                     : std::numeric_limits<double>::quiet_NaN();
        });
  }

  MoveSetsResponse response;
  response.table() =
      processQueryOnTable(*request.query(), tableBuilder.build());
  return response;
}

std::string ModelServer::getGroupName(
    const std::string& objectName,
    const std::string& partitionName) const {
  const auto objectId = universe_->getObjectId(objectName);
  if (partitionName == equivalenceSetsData_->partitionName) {
    const auto groupNamePtr =
        folly::get_ptr(equivalenceSetsData_->objectIdToGroupName, objectId);
    return groupNamePtr
        ? *groupNamePtr
        : fmt::format("Not in partition (object: {})", objectName);
  }

  const auto& partition =
      universe_->getPartition(universe_->getPartitionId(partitionName));
  if (!partition.isDisjoint()) {
    throw std::runtime_error("Expected partition to be disjoint");
  }

  const auto groupIdsPtr =
      folly::get_ptr(partition.getObjectIdToGroupIds(), objectId);
  return groupIdsPtr ? universe_->getEntityName(groupIdsPtr->front())
                     : fmt::format("Not in partition (object: {})", objectName);
}

std::string ModelServer::getScopeItemName(
    const std::string& containerName,
    const entities::Scope* scopePtr) const {
  if (!scopePtr) {
    return containerName;
  }

  const auto containerId = universe_->getContainerId(containerName);
  const auto scopeItemId = scopePtr->getScopeItemId(containerId);
  return scopeItemId
      ? universe_->getEntityName(*scopeItemId)
      : fmt::format("Out of scope (container: {})", containerName);
}

static std::vector<int>
linspace(int64_t start, int64_t end, int64_t maxPoints) {
  assert(end >= start);
  assert(maxPoints >= 2);
  const double dx = (end - start) / static_cast<double>(maxPoints - 1);
  std::vector<int> indices;
  indices.reserve(maxPoints);
  for (int64_t i = 0; i < maxPoints; i++) {
    indices.push_back(int(round(start + dx * i)));
  }
  return indices;
}

folly::coro::Task<MetricDistributionResponse>
ModelServer::getMetricDistribution(
    const MetricDistributionRequest& request) const {
  const auto& entity = *request.entity();
  const auto& table = co_await tableStore_.get(entity);
  const auto& seriesColumn =
      Utils::fetchColumn(table.getColumnData(), *request.metric());
  seriesColumn.requireNumeric("Metric distribution");
  std::vector<double> seriesValues;
  for (auto rowId : table.getRowIds()) {
    seriesValues.push_back(seriesColumn.getDouble(rowId));
  }
  std::sort(seriesValues.begin(), seriesValues.end(), std::greater<>());

  const std::vector<int> sampledIndices = linspace(
      0,
      static_cast<int64_t>(seriesValues.size()) - 1,
      std::min(int(seriesValues.size()), *request.maxPoints()));

  std::vector<MetricDistributionPoint> points;
  for (auto index : sampledIndices) {
    MetricDistributionPoint point;
    point.index() = index;
    point.metricValue() = seriesValues.at(index);
    points.push_back(std::move(point));
  }
  MetricDistributionResponse response;
  response.points() = std::move(points);
  co_return response;
}

std::vector<interface::LocalSearchProfile> ModelServer::getLocalSearchProfiles()
    const {
  if (!solution_) {
    return {};
  }

  return *solution_->problemProfile()->localSearchProfiles();
}

std::vector<LocalSearchStage> ModelServer::getLocalSearchStages() const {
  if (!solution_) {
    return {};
  }
  return buildLocalSearchStages(
      *solution_, solverSpec_, problem_->objective.size());
}

std::vector<double> ModelServer::getObjectiveValues(
    const std::string& objectiveName,
    const std::vector<int32_t>& steps) const {
  const double initialValue = objectiveNameToExpr_.at(objectiveName)->value;
  std::vector<double> values;
  values.reserve(steps.size());
  if (objectiveToValuePerMoveSet_) {
    const auto& valuePerMoveSet =
        objectiveToValuePerMoveSet_->at(objectiveName);
    for (const auto step : steps) {
      values.push_back(step == 0 ? initialValue : valuePerMoveSet.at(step - 1));
    }
    return values;
  }
  // MovesSummary records only the changes, so add them up.
  double value = initialValue;
  size_t moveSetIndex = 0;
  for (const auto step : steps) {
    for (; moveSetIndex < static_cast<size_t>(step); ++moveSetIndex) {
      value += getChangeInObjective(objectiveName, moveSetIndex);
    }
    values.push_back(value);
  }
  return values;
}

std::vector<int32_t> ModelServer::trajectorySteps(
    const TrajectoryRequest& request) const {
  static constexpr int32_t kMaxPoints = 10000;
  waitForMetricsAndObjectiveInit();
  if (!solution_ || !solution_->movesSummary() ||
      !canDisplayObjChangesInMoveSetsTable_) {
    throw std::runtime_error(
        "The run has no per-move-set objective changes to chart");
  }
  const auto numMoveSets =
      static_cast<int32_t>(solution_->movesSummary()->size());
  const auto begin = request.moveSetBegin().value_or(0);
  const auto end = request.moveSetEnd().value_or(numMoveSets);
  if (begin < 0 || begin > end || end > numMoveSets) {
    throw std::runtime_error(
        fmt::format(
            "Invalid move set range [{}, {}) for {} move sets",
            begin,
            end,
            numMoveSets));
  }
  if (*request.maxPoints() > kMaxPoints) {
    throw std::runtime_error(
        fmt::format(
            "maxPoints must be at most {}, got {}",
            kMaxPoints,
            *request.maxPoints()));
  }
  return sampleSteps(begin, end, *request.maxPoints());
}

TupleTrajectoryResponse ModelServer::getTupleTrajectory(
    const TrajectoryRequest& request) const {
  TupleTrajectoryResponse response;
  response.steps() = trajectorySteps(request);
  const auto& steps = *response.steps();
  auto& tupleValues = *response.tupleValues();
  tupleValues.assign(
      static_cast<size_t>(problem_->objective.size()),
      std::vector<double>(steps.size(), 0.0));
  for (const auto& objective : tupleObjectives_) {
    const auto values = getObjectiveValues(objective.name, steps);
    auto& totals = tupleValues.at(static_cast<size_t>(objective.tupleIndex));
    for (const auto i : folly::irange(steps.size())) {
      totals[i] += values[i];
    }
  }
  return response;
}

ObjectiveTrajectoryResponse ModelServer::getObjectiveTrajectory(
    const TrajectoryRequest& request) const {
  ObjectiveTrajectoryResponse response;
  response.steps() = trajectorySteps(request);
  const auto& steps = *response.steps();
  const auto moveSets = folly::irange(
      static_cast<size_t>(steps.front()), static_cast<size_t>(steps.back()));
  const auto& precision = universe_->getPrecision();
  for (const auto& objective : tupleObjectives_) {
    const bool changed = std::any_of(
        moveSets.begin(), moveSets.end(), [&](const size_t moveSetIndex) {
          return !precision.isZero(
              getChangeInObjective(objective.name, moveSetIndex));
        });
    if (!changed) {
      continue;
    }
    ObjectiveTrajectory trajectory;
    trajectory.name() = objective.name;
    trajectory.tupleIndex() = objective.tupleIndex;
    trajectory.values() = getObjectiveValues(objective.name, steps);
    response.objectives()->push_back(std::move(trajectory));
  }
  return response;
}

const Table& ModelServer::tablulateMetricCollection(
    interface::thrift::MetricCollectionType metricType,
    const Assignment& assignmentA,
    const Assignment& assignmentB) const {
  // Ensure metrics->fullApply() (and the bundled initObjectiveNameToExpr)
  // have completed before tabulating.
  waitForMetricsAndObjectiveInit();
  return *metricCollectionTypeToFullTableCache_.getSavedOrCompute(
      std::make_tuple(metricType, assignmentA, assignmentB), [&]() {
        const auto changeSetA = getChangesFromInitial(assignmentA);
        const auto changeSetB = getChangesFromInitial(assignmentB);
        const auto& orchestrator = problem_->getOrchestrator();
        const auto& universe = problem_->getUniverse();
        const auto& metrics = *materialized_->metrics;
        return std::make_unique<const Table>(tabulateMetricCollection(
            metrics,
            metricType,
            {.universe = universe,
             .orchestrator = orchestrator,
             .changeSetA = changeSetA,
             .changeSetB = changeSetB}));
      });
}

Result ModelServer::evaluateMetricCollection(
    const Query& query,
    const Assignment& assignmentA,
    const Assignment& assignmentB) const {
  if (!materialized_->metrics) {
    throw std::runtime_error("No metrics found");
  }
  const auto& table = tablulateMetricCollection(
      metricCollectionNameToType_.at(*query.entity()),
      assignmentA,
      assignmentB);
  return processQueryOnTable(query, table);
}

EvaluationResult ModelServer::evaluate(const Assignment& assignment) const {
  // Ensure initObjectiveNameToExpr() has completed before evaluating soft
  // constraints / user goals
  waitForMetricsAndObjectiveInit();
  auto& orchestrator = problem_->getOrchestrator();
  EvaluationResult result;
  Context context;
  context.changes() = getChangesFromInitial(assignment);

  // Hard constraints.
  for (auto constraintId : universe_->getConstraints().getConstraintIds()) {
    auto expression = materialized_->hardConstraints.at(constraintId);
    double value = orchestrator.evaluate(expression.get(), context);

    ExpressionResult entry;
    entry.id() = expression->getId();
    entry.type() = ExpressionType::CONSTRAINT;
    entry.name() = universe_->getEntityName(constraintId);
    entry.description() = expression->description;
    entry.value() = value;
    entry.tupleIndex() = 0;
    result.expressions()->push_back(std::move(entry));
  }

  // Soft constraints.
  for (auto constraintId : universe_->getConstraints().getConstraintIds()) {
    auto expressionPtr =
        folly::get_ptr(materialized_->softConstraints, constraintId);
    if (expressionPtr == nullptr) {
      continue;
    }
    auto expression = *expressionPtr;
    double value = orchestrator.evaluate(expression.get(), context);
    auto& constraint = universe_->getConstraints().getConstraint(constraintId);

    ExpressionResult entry;
    entry.id() = expression->getId();
    entry.type() = ExpressionType::OBJECTIVE;
    entry.name() = universe_->getEntityName(constraintId);
    entry.description() = expression->description;
    entry.value() = value;
    entry.tupleIndex() = constraint.getTupleIndex();
    if (const auto penalty = folly::get_ptr(
            materialized_->softConstraintPenalties, constraintId)) {
      entry.penaltyValue() = orchestrator.evaluate(penalty->get(), context);
    }
    result.expressions()->push_back(std::move(entry));
  }

  // Goals.
  for (auto goalId : universe_->getGoals().getGoalIds()) {
    auto& goal = universe_->getGoals().getGoal(goalId);
    auto expression = materialized_->userGoals.at(goalId);
    double value = orchestrator.evaluate(expression.get(), context);

    ExpressionResult entry;
    entry.id() = expression->getId();
    entry.type() = ExpressionType::OBJECTIVE;
    entry.name() = universe_->getEntityName(goalId);
    entry.description() = expression->description;
    entry.value() = value;
    entry.tupleIndex() = goal.getTupleIndex();
    if (const auto penalty =
            folly::get_ptr(materialized_->userPenalties, goalId)) {
      entry.penaltyValue() = orchestrator.evaluate(penalty->get(), context);
    }
    result.expressions()->push_back(std::move(entry));
  }

  return result;
}

GoalSpec ModelServer::getGoalSpec(const std::string& name) const {
  auto goalId = universe_->getGoalId(name);
  auto& goal = universe_->getGoals().getGoal(goalId);

  GoalSpec result;
  result.name() = name;
  result.weight() = goal.getWeight();
  result.tupleIndex() = goal.getTupleIndex();
  result.specJson() = interface::Serializer::serialize(goal.getSpec());
  result.id() = goalId.asInt();
  return result;
}

ConstraintSpec ModelServer::getConstraintSpec(const std::string& name) const {
  auto constraintId = universe_->getConstraintId(name);
  auto& constraint = universe_->getConstraints().getConstraint(constraintId);

  ConstraintSpec result;
  result.name() = name;
  result.invalidCost() = constraint.getInvalidCost();
  result.invalidState() = constraint.getInvalidState();
  result.policy() = constraint.getPolicy();
  result.specJson() = interface::Serializer::serialize(constraint.getSpec());
  result.id() = constraintId.asInt();
  return result;
}

EditProblemResponse ModelServer::editProblem(
    const EditProblemRequest& request) const {
#ifdef REBALANCER_OSS_BUILD
  std::ignore = request;
  throw std::runtime_error("Editing problems is not supported in OSS Explorer");
#else
  // Create a set of IDs to delete
  std::set<int> toDeleteIds;
  for (const auto& constraint : *request.toDelete().value().constraints()) {
    toDeleteIds.emplace(universe_->getConstraintId(constraint).asInt());
  }
  for (const auto& goal : *request.toDelete().value().goals()) {
    try {
      toDeleteIds.emplace(universe_->getGoalId(goal).asInt());
    } catch (const std::out_of_range&) {
      // soft constraint
      toDeleteIds.emplace(universe_->getConstraintId(goal).asInt());
    }
  }

  // Create a copy of the problem and edit it
  interface::AssignmentProblem editedProblem = folly::copy(problemSpec_);
  editedProblem.runId() = UuidGenerator::genString();
  auto editedUniverse = universe_->toThrift();
  // Filter out deleted IDs from the ID store
  auto editedIdStore = folly::copy(*editedUniverse.idStore());
  editedIdStore.constraintIds() =
      Utils::filterOut(toDeleteIds, *editedIdStore.constraintIds());
  editedIdStore.goalIds() =
      Utils::filterOut(toDeleteIds, *editedIdStore.goalIds());
  editedUniverse.idStore() = std::move(editedIdStore);
  // Filter out deleted constraints and goals
  editedUniverse.constraints().value().constraints() = Utils::filterOut(
      toDeleteIds, *editedUniverse.constraints().value().constraints());
  editedUniverse.goals().value().goals() =
      Utils::filterOut(toDeleteIds, *editedUniverse.goals().value().goals());
  editedProblem.universe() = std::move(editedUniverse);

  // Upload edited problem to Manifold
  interface::Bundle bundle;
  bundle.problem() = std::move(editedProblem);
  interface::Manifold::upload(bundle, *bundle.problem()->runId());

  // Return the response
  EditProblemResponse response;
  response.manifoldId() = std::move(*bundle.problem()->runId());
  return response;
#endif
}

TreeNodeResponse ModelServer::getTreeNode(
    const TreeNodeRequest& request) const {
  // Ensure initObjectiveNameToExpr() has completed before evaluating
  // expressions
  waitForMetricsAndObjectiveInit();
  const auto* expression = expressionIdToPtr_.at(*request.expressionId());

  auto queryRef = request.search()->query();
  std::optional<Set<ExpressionId>> matchingChildIds;
  if (queryRef.has_value() && !queryRef->empty()) {
    auto searchResult = findMatchingChildren(expression, *queryRef, *universe_);
    std::string_view searchStatus;
    if (!searchResult.entityFound) {
      searchStatus = "unknown entity";
    } else if (searchResult.matchingChildIds.empty()) {
      searchStatus = "no matching children";
    } else {
      searchStatus = "found";
    }
    XLOG(INFO) << "getTreeNode called with search query: " << *queryRef << ' '
               << searchStatus;
    matchingChildIds = std::move(searchResult.matchingChildIds);
  }

  const auto computeBoundAndAddToProperties = [](const Expression* expr,
                                                 ExpressionProperties&
                                                     properties,
                                                 Context& context) {
    try {
      const auto [lb, ub] = expr->lowerAndUpperBounds(context);
      properties.properties()->emplace(
          "lower bound", PropertiesHelper::makeDoubleValue(lb));
      properties.properties()->emplace(
          "upper bound", PropertiesHelper::makeDoubleValue(ub));
    } catch (const std::exception& e) {
      XLOGF(
          INFO,
          "Not adding lower and upper bounds for expression of type '{}' because of error: {}",
          expr->getType(),
          e.what());
    }
  };

  Context sourceContext;
  sourceContext.changes() = getChangesFromInitial(*request.sourceAssignment());

  Context destinationContext;
  destinationContext.changes() =
      getChangesFromInitial(*request.destinationAssignment());

  auto& orchestrator = problem_->getOrchestrator();

  TreeNodeResponse result;
  result.node()->expressionId() = expression->getId();
  result.node()->expressionType() = expression->getType();
  result.node()->description() = expression->description;
  result.node()->sourceValue() =
      orchestrator.evaluate(expression, sourceContext);
  result.node()->destinationValue() =
      orchestrator.evaluate(expression, destinationContext);
  result.node()->coefficient() = 1.0;

  auto& properties = *result.node()->properties();
  properties = replaceIdsWithNames(expression->getProperties());
  computeBoundAndAddToProperties(expression, properties, sourceContext);

  for (const auto& child : expression->children()) {
    if (matchingChildIds.has_value() &&
        !matchingChildIds->contains(child->getId())) {
      continue;
    }
    TreeNode node;
    node.expressionId() = child->getId();
    node.expressionType() = child->getType();
    node.description() = child->description;
    node.sourceValue() = orchestrator.evaluate(child.get(), sourceContext);
    node.destinationValue() =
        orchestrator.evaluate(child.get(), destinationContext);
    node.coefficient() = expression->getChildCoefficient(child.get());
    auto& childProperties = *node.properties();
    childProperties = replaceIdsWithNames(child->getProperties());
    computeBoundAndAddToProperties(child.get(), childProperties, sourceContext);

    result.children()->push_back(std::move(node));
  }

  auto getMetric = [&request](const TreeNode& node) -> double {
    auto metric = *request.childrenOrderMetric();
    const double coefficient = *node.coefficient();
    if (metric == TreeNodeOrderMetric::SOURCE_VALUE) {
      return coefficient * *node.sourceValue();
    }
    if (metric == TreeNodeOrderMetric::DESTINATION_VALUE) {
      return coefficient * *node.destinationValue();
    }
    if (metric == TreeNodeOrderMetric::DELTA_VALUE) {
      return coefficient * (*node.destinationValue() - *node.sourceValue());
    }
    throw std::runtime_error("unknown node order metric");
  };

  // Sort children by metric in ascending order.
  std::sort(
      result.children()->begin(),
      result.children()->end(),
      [&getMetric](const TreeNode& node1, const TreeNode& node2) {
        return getMetric(node1) < getMetric(node2);
      });

  // Reverse order if descending order is requested.
  if (*request.childrenOrderDirection() == OrderDirection::DESCENDING) {
    std::reverse(result.children()->begin(), result.children()->end());
  }

  // Apply pagination.
  const size_t firstItem = std::min(
      result.children()->size(), size_t(*request.childrenPage()->offset()));
  const size_t lastItem = std::min(
      result.children()->size(), firstItem + *request.childrenPage()->limit());
  result.children() = {
      result.children()->begin() + firstItem,
      result.children()->begin() + lastItem};

  return result;
}

void ModelServer::initExpressionIdToPtr() {
  const std::vector<Expression*> roots;
  for (auto& [_, expression] : materialized_->hardConstraints) {
    initExpressionIdToPtr(expression.get());
  }
  for (auto& [_, expression] : materialized_->softConstraints) {
    initExpressionIdToPtr(expression.get());
  }
  for (auto& [_, expression] : materialized_->userGoals) {
    initExpressionIdToPtr(expression.get());
  }
}

void ModelServer::initExpressionIdToPtr(Expression* expression) {
  auto expressionId = expression->getId();
  if (!expressionIdToPtr_.insert(std::make_pair(expressionId, expression))
           .second) {
    // This expression has been initialized before.
    return;
  }
  for (const auto& child : expression->children()) {
    initExpressionIdToPtr(child.get());
  }
}

void ModelServer::runMetricsAndObjectiveInit() {
  // Both functions below mutate Expressions since they both call
  // fullApply/partialApply(). Therefore, they must run serially to avoid race
  // conditions.
  if (materialized_->metrics) {
    materialized_->metrics->fullApply(initialAssignment_);
  }
  initObjectiveNameToExpr();
}

void ModelServer::startMetricsAndObjectiveInitAsync() {
  metricsAndObjectiveInitFuture_ = folly::via(executor_.get(), [this]() {
                                     runMetricsAndObjectiveInit();
                                   }).semi();
}

void ModelServer::waitForMetricsAndObjectiveInit() const {
  folly::call_once(metricsAndObjectiveInitOnceFlag_, [this]() {
    if (metricsAndObjectiveInitFuture_.valid()) {
      std::move(metricsAndObjectiveInitFuture_).get();
    }
  });
}

ExpressionProperties ModelServer::replaceIdsWithNames(
    ExpressionProperties properties) const {
  for (auto& [name, value] : *properties.properties()) {
    value = replaceIdsWithNames(std::move(value));
  }
  return properties;
}

ExpressionPropertyValue ModelServer::replaceIdsWithNames(
    ExpressionPropertyValue value) const {
  switch (value.getType()) {
    case ExpressionPropertyValue::Type::valueContainerIdList:
      return replaceIdsWithNames(std::move(*value.valueContainerIdList()));
    case ExpressionPropertyValue::Type::valueObjectIdDoubleMap:
      return replaceIdsWithNames(std::move(*value.valueObjectIdDoubleMap()));
    case ExpressionPropertyValue::Type::valueObjectId:
      return replaceIdsWithNames(std::move(*value.valueObjectId()));
    case ExpressionPropertyValue::Type::valueContainerId:
      return replaceIdsWithNames(std::move(*value.valueContainerId()));
    default:
      return value;
  }
}

ExpressionPropertyValue ModelServer::replaceIdsWithNames(
    ExpressionPropertyValueContainerIdList value) const {
  ExpressionPropertyValueContainerNameList valueContainerNameList;
  valueContainerNameList.value()->reserve(value.value()->size());
  for (const int containerInt : *value.value()) {
    auto containerId = entities::ContainerId(containerInt);
    auto& containerName = universe_->getEntityName(containerId);
    valueContainerNameList.value()->push_back(containerName);
  }
  ExpressionPropertyValue newValue;
  newValue.valueContainerNameList() = std::move(valueContainerNameList);
  return newValue;
}

ExpressionPropertyValue ModelServer::replaceIdsWithNames(
    ExpressionPropertyValueObjectIdDoubleMap value) const {
  ExpressionPropertyValueObjectNameDoubleMap valueObjectNameDoubleMap;
  for (auto& [objectInt, objectValue] : *value.value()) {
    auto objectId = entities::ObjectId(objectInt);
    auto& objectName = universe_->getEntityName(objectId);
    valueObjectNameDoubleMap.value()[objectName] = objectValue;
  }
  ExpressionPropertyValue newValue;
  newValue.valueObjectNameDoubleMap() = std::move(valueObjectNameDoubleMap);
  return newValue;
}

ExpressionPropertyValue ModelServer::replaceIdsWithNames(
    ExpressionPropertyValueObjectId value) const {
  ExpressionPropertyValueObjectName valueObjectName;
  auto objectId = entities::ObjectId(*value.value());
  auto& objectName = universe_->getEntityName(objectId);
  valueObjectName.value() = objectName;
  ExpressionPropertyValue newValue;
  newValue.valueObjectName() = std::move(valueObjectName);
  return newValue;
}

ExpressionPropertyValue ModelServer::replaceIdsWithNames(
    ExpressionPropertyValueContainerId value) const {
  ExpressionPropertyValueContainerName valueContainerName;
  auto containerId = entities::ContainerId(*value.value());
  auto& containerName = universe_->getEntityName(containerId);
  valueContainerName.value() = containerName;
  ExpressionPropertyValue newValue;
  newValue.valueContainerName() = std::move(valueContainerName);
  return newValue;
}

folly::coro::Task<ExportTableResponse> ModelServer::exportTable(
    const ExportTableRequest& request) const {
  const auto& tableName = *request.tableName();
  const auto* tablePtr = co_await tableStore_.tryGet(tableName);

  if (!tablePtr) {
    auto metricCollectionPtr =
        folly::get_ptr(metricCollectionNameToType_, tableName);
    if (metricCollectionPtr) {
      if (!request.assignmentA().has_value() ||
          !request.assignmentB().has_value()) {
        throw std::runtime_error(
            fmt::format(
                "Evaluating metric collection '{}' requires both assignment to be set in ExportTableRequest",
                tableName));
      }
      tablePtr = &tablulateMetricCollection(
          *metricCollectionPtr,
          request.assignmentA().value(),
          request.assignmentB().value());
    }
  }

  if (!tablePtr) {
    throw std::runtime_error(fmt::format("Unknown table {} ", tableName));
  }

#ifdef REBALANCER_OSS_BUILD
  throw std::runtime_error(
      "Exporting tables to Presto is not supported in OSS Explorer");
#else
  co_return exportTableRequestToResponseCache_.getSavedOrCompute(request, [&]() {
    auto requestUUID = UuidGenerator::genString();
    auto timeNow = std::time(nullptr);
    auto prestoTableName = PrestoUtils::getSanitizedOrThrow(
        fmt::format(
            "{}_{}_{}",
            *request.tableName(),
            std::move(requestUUID),
            std::move(timeNow)));

    PrestoUtils::createPrestoTableAndInsertRows(
        *tablePtr, prestoTableName, kPrestoNamespace, kRetentionDays);
    auto prestoUrl = fmt::format(
        "https://www.internalfb.com/intern/scuba/query/?dataset={}&pool=presto:{}&view=samples_client",
        prestoTableName,
        kPrestoNamespace);
    XLOGF(
        INFO,
        "Exported table {}; presto URL: {}",
        *request.tableName(),
        prestoUrl);

    ExportTableResponse response;
    response.tableName() = std::move(prestoTableName);
    response.tableNamespace() = kPrestoNamespace;
    response.urlToTable() = std::move(prestoUrl);
    return response;
  });
#endif
}

int ModelServer::getExpressionCount() const {
  return expressionIdToPtr_.size();
}

} // namespace facebook::rebalancer::explorer
