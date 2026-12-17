/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type {
  Assignment,
  BundleExpirationResponse,
  ConstraintSpecResponse,
  DataResponse,
  EvaluateResponse,
  GoalSpecResponse,
  Handle,
  HandleResponse,
  LocalSearchProfilesResponse,
  LocalSearchStagesResponse,
  MetricDistributionRequest,
  MetricDistributionResponse,
  MovesBetweenAssignmentsResponse,
  MoveSetsRequest,
  MoveSetsResponse,
  ProblemMetadataResponse,
  Query,
  Result,
  SandboxStatusResponse,
  TreeNodeRequest,
  TreeNodeResponse,
  TypeaheadResponse,
  ObjectiveTrajectoryResponse,
  TrajectoryRequest,
  TupleTrajectoryResponse,
} from './rebalancer-explorer-types';
import {
  reportSandboxUnloaded,
  SANDBOX_UNLOADED,
  SandboxUnloadedError,
} from './sandbox-lifecycle';

export const DEFAULT_EXPIRATION_DAYS = 90;
export const SECONDS_PER_DAY = 86_400;
const MAX_MANIFOLD_EXPIRATION_TIMESTAMP_SECONDS = 2_147_483_647;
const MAX_EXPIRATION_EXTENSION_DAYS = Math.floor(
  MAX_MANIFOLD_EXPIRATION_TIMESTAMP_SECONDS / SECONDS_PER_DAY,
);

export function isValidExpirationDays(extensionDays: number): boolean {
  return (
    Number.isSafeInteger(extensionDays) &&
    extensionDays >= 0 &&
    extensionDays <= MAX_EXPIRATION_EXTENSION_DAYS
  );
}

export function expirationDaysToSeconds(extensionDays: number): number {
  return extensionDays * SECONDS_PER_DAY;
}

export function getExpirationExtensionSecondsFromNow(
  currentExpiration: number,
  extensionDays: number,
  nowMs: number = Date.now(),
): number | null {
  if (
    !Number.isSafeInteger(currentExpiration) ||
    currentExpiration < 0 ||
    !isValidExpirationDays(extensionDays)
  ) {
    return null;
  }
  if (currentExpiration === 0 || extensionDays === 0) {
    return 0;
  }

  const extendedExpiration =
    currentExpiration + expirationDaysToSeconds(extensionDays);
  const secondsFromNow = extendedExpiration - Math.floor(nowMs / 1000);
  if (
    !Number.isSafeInteger(extendedExpiration) ||
    extendedExpiration > MAX_MANIFOLD_EXPIRATION_TIMESTAMP_SECONDS ||
    secondsFromNow <= 0
  ) {
    return null;
  }
  return secondsFromNow;
}

async function parseBundleExpirationResponse(
  response: Response,
): Promise<BundleExpirationResponse> {
  const body: unknown = await response.json();
  if (
    typeof body !== 'object' ||
    body == null ||
    !('expiresAt' in body) ||
    typeof body.expiresAt !== 'number' ||
    !Number.isFinite(body.expiresAt) ||
    !Number.isInteger(body.expiresAt) ||
    body.expiresAt < 0
  ) {
    throw new Error('Invalid expiration response');
  }

  return {expiresAt: body.expiresAt};
}

export async function fetchHandle(manifoldId: string): Promise<HandleResponse> {
  const response = await fetch('/api/rebalancer/handle', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({manifoldId}),
  });

  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error ?? 'Failed to fetch handle');
  }

  return response.json();
}

interface ApiErrorBody {
  error?: string;
  code?: string;
}

/**
 * POSTs `payload` and the handle to a handle-scoped API route. When the
 * server has unloaded the handle's sandbox, reports the handle to
 * `onSandboxUnloaded` listeners and throws `SandboxUnloadedError`.
 */
async function postWithHandle<T>(
  route: string,
  handle: Handle,
  payload: Record<string, unknown>,
  failureMessage: string,
): Promise<T> {
  const response = await fetch(`/api/rebalancer/${route}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({handle, ...payload}),
  });

  if (response.ok) {
    return response.json();
  }

  const body: ApiErrorBody | null = await response.json().catch(() => null);
  const message = body?.error ?? failureMessage;
  if (response.status === 410 && body?.code === SANDBOX_UNLOADED) {
    reportSandboxUnloaded(handle);
    throw new SandboxUnloadedError(message);
  }
  throw new Error(message);
}

export async function fetchSandboxStatus(
  handle: Handle,
): Promise<SandboxStatusResponse> {
  return postWithHandle(
    'sandbox-status',
    handle,
    {},
    'Failed to fetch sandbox status',
  );
}

export async function fetchProblemMetadata(
  handle: Handle,
): Promise<ProblemMetadataResponse> {
  return postWithHandle(
    'problem-metadata',
    handle,
    {},
    'Failed to fetch problem metadata',
  );
}

export async function extendBundleExpiration(
  handle: Handle,
  extensionDays: number,
): Promise<BundleExpirationResponse> {
  const response = await fetch('/api/rebalancer/bundle-expiration', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'fetch',
    },
    credentials: 'include',
    body: JSON.stringify({handle, extensionDays}),
  });

  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error ?? 'Failed to extend expiration');
  }

  return parseBundleExpirationResponse(response);
}

export async function fetchBundleExpiration(
  handle: Handle,
): Promise<BundleExpirationResponse> {
  const params = new URLSearchParams({
    manifoldId: handle.manifoldId,
    host: handle.host,
    port: handle.port.toString(),
    taskId: handle.taskId.toString(),
  });
  const response = await fetch(`/api/rebalancer/bundle-expiration?${params}`, {
    credentials: 'include',
    cache: 'no-store',
  });

  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error ?? 'Failed to fetch expiration');
  }

  return parseBundleExpirationResponse(response);
}

export async function fetchEvaluation(
  handle: Handle,
  assignment: Assignment,
): Promise<EvaluateResponse> {
  return postWithHandle(
    'evaluate',
    handle,
    {assignment},
    'Failed to fetch evaluation',
  );
}

export async function fetchEntityData(
  handle: Handle,
  query: Query,
): Promise<DataResponse> {
  return postWithHandle(
    'entity-data',
    handle,
    {query},
    'Failed to fetch entity data',
  );
}

export async function fetchMetricDistribution(
  handle: Handle,
  requests: MetricDistributionRequest[],
): Promise<MetricDistributionResponse[]> {
  const body = await postWithHandle<{responses: MetricDistributionResponse[]}>(
    'metric-distribution',
    handle,
    {requests},
    'Failed to fetch metric distribution',
  );
  return body.responses;
}

export async function fetchTypeahead(
  handle: Handle,
  entity: string,
  query: string,
  limit: number,
): Promise<TypeaheadResponse> {
  return postWithHandle(
    'typeahead',
    handle,
    {entity, query, limit},
    'Failed to fetch typeahead results',
  );
}

export async function fetchGoalSpec(
  handle: Handle,
  name: string,
): Promise<GoalSpecResponse> {
  return postWithHandle(
    'goal-spec',
    handle,
    {name},
    'Failed to fetch goal spec',
  );
}

export async function fetchConstraintSpec(
  handle: Handle,
  name: string,
): Promise<ConstraintSpecResponse> {
  return postWithHandle(
    'constraint-spec',
    handle,
    {name},
    'Failed to fetch constraint spec',
  );
}

export async function fetchTreeNode(
  handle: Handle,
  request: TreeNodeRequest,
): Promise<TreeNodeResponse> {
  return postWithHandle(
    'tree-node',
    handle,
    {request},
    'Failed to fetch tree node',
  );
}

export async function fetchMovesBetween(
  handle: Handle,
  source: Assignment,
  destination: Assignment,
): Promise<MovesBetweenAssignmentsResponse> {
  return postWithHandle(
    'moves-between',
    handle,
    {source, destination},
    'Failed to fetch moves between assignments',
  );
}

export async function fetchMoveSets(
  handle: Handle,
  request: MoveSetsRequest,
): Promise<MoveSetsResponse> {
  return postWithHandle(
    'move-sets',
    handle,
    {request},
    'Failed to fetch move sets',
  );
}

export async function fetchLocalSearchProfiles(
  handle: Handle,
): Promise<LocalSearchProfilesResponse> {
  return postWithHandle(
    'local-search-profiles',
    handle,
    {},
    'Failed to fetch local search profiles',
  );
}

export async function fetchLocalSearchStages(
  handle: Handle,
): Promise<LocalSearchStagesResponse> {
  return postWithHandle(
    'local-search-stages',
    handle,
    {},
    'Failed to fetch local search stages',
  );
}

export async function fetchTupleTrajectory(
  handle: Handle,
  request: TrajectoryRequest,
): Promise<TupleTrajectoryResponse> {
  return postWithHandle(
    'tuple-trajectory',
    handle,
    {request},
    'Failed to fetch the priority totals',
  );
}

export async function fetchObjectiveTrajectory(
  handle: Handle,
  request: TrajectoryRequest,
): Promise<ObjectiveTrajectoryResponse> {
  return postWithHandle(
    'objective-trajectory',
    handle,
    {request},
    'Failed to fetch the objective values',
  );
}

export async function fetchMetricCollection(
  handle: Handle,
  query: Query,
  assignmentA: Assignment,
  assignmentB: Assignment,
): Promise<Result> {
  return postWithHandle(
    'evaluate-metric-collection',
    handle,
    {query, assignmentA, assignmentB},
    'Failed to fetch metric collection',
  );
}
