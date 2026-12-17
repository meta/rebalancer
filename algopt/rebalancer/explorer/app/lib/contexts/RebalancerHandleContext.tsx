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

'use client';

import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useState,
} from 'react';

import {handleReducer, INITIAL_HANDLE_STATE} from '@/lib/handle-state';
import type {Handle} from '@/lib/rebalancer-explorer-types';
import {fetchHandle} from '@/lib/rebalancer-explorer-api';
import {clearSandboxCaches, onSandboxUnloaded} from '@/lib/sandbox-lifecycle';

interface RebalancerHandleContextValue {
  runId: string | null;
  handle: Handle | null;
  loading: boolean;
  error: string | null;
  /** The run is loading again because the server unloaded it. */
  reloading: boolean;
}

const RebalancerHandleContext = createContext<RebalancerHandleContextValue>({
  runId: null,
  handle: null,
  loading: true,
  error: null,
  reloading: false,
});

/**
 * Resolves the run's handle, and resolves it again (which loads the sandbox
 * again) when a call finds that the server has unloaded the sandbox.
 */
export function RebalancerHandleProvider({
  runId,
  children,
}: {
  runId: string;
  children: React.ReactNode;
}) {
  const [state, dispatch] = useReducer(handleReducer, INITIAL_HANDLE_STATE);

  const [prevRunId, setPrevRunId] = useState(runId);
  if (runId !== prevRunId) {
    setPrevRunId(runId);
    dispatch({type: 'reset'});
  }

  useEffect(
    () =>
      onSandboxUnloaded(handle =>
        dispatch({type: 'unloaded', handle, now: Date.now()}),
      ),
    [],
  );

  const {resolution} = state;
  useEffect(() => {
    let cancelled = false;

    clearSandboxCaches();
    fetchHandle(runId)
      .then(response => {
        if (!cancelled) {
          dispatch({type: 'resolved', handle: response.handle});
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          dispatch({
            type: 'failed',
            error:
              err instanceof Error ? err.message : 'Failed to fetch handle',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [runId, resolution]);

  const {handle, loading, error, reloading} = state;
  return (
    <RebalancerHandleContext.Provider
      value={{runId, handle, loading, error, reloading}}>
      {children}
    </RebalancerHandleContext.Provider>
  );
}

export function useRebalancerHandle(): RebalancerHandleContextValue {
  return useContext(RebalancerHandleContext);
}
