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

import {describe, expect, it} from 'vitest';

import {
  handleReducer,
  type HandleState,
  INITIAL_HANDLE_STATE,
  MIN_RELOAD_INTERVAL_MS,
  RELOAD_LOOP_ERROR,
} from '@/lib/handle-state';
import type {Handle} from '@/lib/rebalancer-explorer-types';

function makeHandle(): Handle {
  return {manifoldId: 'run', host: '::1', port: 1234, taskId: 4};
}

function loaded(handle: Handle, extra: Partial<HandleState> = {}): HandleState {
  return {...INITIAL_HANDLE_STATE, handle, loading: false, ...extra};
}

describe('handleReducer', () => {
  it('stores the resolved handle', () => {
    const handle = makeHandle();
    expect(
      handleReducer(INITIAL_HANDLE_STATE, {type: 'resolved', handle}),
    ).toEqual(loaded(handle));
  });

  it('stores a resolution failure', () => {
    expect(
      handleReducer(INITIAL_HANDLE_STATE, {type: 'failed', error: 'boom'}),
    ).toEqual({...INITIAL_HANDLE_STATE, loading: false, error: 'boom'});
  });

  it('resolves the handle again when its sandbox is unloaded', () => {
    const handle = makeHandle();
    expect(
      handleReducer(loaded(handle), {type: 'unloaded', handle, now: 1000}),
    ).toEqual({
      handle: null,
      loading: true,
      error: null,
      reloading: true,
      resolution: 1,
      reloadedAt: 1000,
    });
  });

  it('reloads once for every failure of the batch that found the sandbox unloaded', () => {
    const handle = makeHandle();
    const reloading = handleReducer(loaded(handle), {
      type: 'unloaded',
      handle,
      now: 1000,
    });
    expect(
      handleReducer(reloading, {type: 'unloaded', handle, now: 1001}),
    ).toBe(reloading);
  });

  it('ignores a late failure of a call made with an older handle', () => {
    // Same server and task, but a newer resolution.
    const current = loaded(makeHandle(), {resolution: 1, reloadedAt: 1000});
    expect(
      handleReducer(current, {
        type: 'unloaded',
        handle: makeHandle(),
        now: 2000,
      }),
    ).toBe(current);
  });

  it('stops reloading when the run is unloaded again soon after a reload', () => {
    const handle = makeHandle();
    const state = loaded(handle, {
      reloading: true,
      resolution: 1,
      reloadedAt: 1000,
    });
    expect(
      handleReducer(state, {
        type: 'unloaded',
        handle,
        now: 1000 + MIN_RELOAD_INTERVAL_MS - 1,
      }),
    ).toEqual({
      ...state,
      handle: null,
      error: RELOAD_LOOP_ERROR,
      reloading: false,
    });
  });

  it('reloads again once the last reload is long past', () => {
    const handle = makeHandle();
    const now = 1000 + MIN_RELOAD_INTERVAL_MS;
    expect(
      handleReducer(loaded(handle, {resolution: 1, reloadedAt: 1000}), {
        type: 'unloaded',
        handle,
        now,
      }),
    ).toEqual({
      handle: null,
      loading: true,
      error: null,
      reloading: true,
      resolution: 2,
      reloadedAt: now,
    });
  });

  it('starts over for another run', () => {
    const state = loaded(makeHandle(), {
      reloading: true,
      resolution: 3,
      reloadedAt: 1000,
    });
    expect(handleReducer(state, {type: 'reset'})).toEqual({
      ...INITIAL_HANDLE_STATE,
      resolution: 3,
    });
  });
});
