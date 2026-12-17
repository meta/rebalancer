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

/**
 * @format
 */

/**
 * State of a run's handle in `RebalancerHandleProvider`: resolved once on
 * entry, and again whenever a call finds that the server has unloaded the
 * sandbox (see sandbox-lifecycle.ts).
 */

import type {Handle} from './rebalancer-explorer-types';

/**
 * A run unloaded again this soon after the last reload is not reloaded
 * again: a server that cannot keep it loaded would otherwise reload it
 * forever.
 */
export const MIN_RELOAD_INTERVAL_MS = 10 * 60 * 1000;

export const RELOAD_LOOP_ERROR =
  'The server unloaded this run again soon after loading it.';

export interface HandleState {
  handle: Handle | null;
  loading: boolean;
  error: string | null;
  /** The run is loading again because the server unloaded it. */
  reloading: boolean;
  /** Counts the times the handle had to be resolved again. */
  resolution: number;
  /** When the last reload started, in milliseconds since the epoch. */
  reloadedAt: number | null;
}

export type HandleAction =
  | {type: 'reset'}
  | {type: 'resolved'; handle: Handle}
  | {type: 'failed'; error: string}
  | {type: 'unloaded'; handle: Handle; now: number};

export const INITIAL_HANDLE_STATE: HandleState = {
  handle: null,
  loading: true,
  error: null,
  reloading: false,
  resolution: 0,
  reloadedAt: null,
};

export function handleReducer(
  state: HandleState,
  action: HandleAction,
): HandleState {
  switch (action.type) {
    case 'reset':
      return {...INITIAL_HANDLE_STATE, resolution: state.resolution};
    case 'resolved':
      return {...state, handle: action.handle, loading: false, error: null};
    case 'failed':
      return {...state, handle: null, loading: false, error: action.error};
    case 'unloaded':
      // Only the current handle counts: each resolution makes a new object,
      // so late failures of calls made with an older handle are ignored, and
      // so are the other failures of the call batch that started a reload.
      if (action.handle !== state.handle) {
        return state;
      }
      if (
        state.reloadedAt != null &&
        action.now - state.reloadedAt < MIN_RELOAD_INTERVAL_MS
      ) {
        return {
          ...state,
          handle: null,
          loading: false,
          error: RELOAD_LOOP_ERROR,
          reloading: false,
        };
      }
      return {
        handle: null,
        loading: true,
        error: null,
        reloading: true,
        resolution: state.resolution + 1,
        reloadedAt: action.now,
      };
  }
}
