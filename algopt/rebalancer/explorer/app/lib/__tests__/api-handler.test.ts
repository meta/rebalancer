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

import {NextRequest} from 'next/server';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {createHandleRoute} from '@/lib/api-handler';
import {RebalancerExplorerBackendError} from '@/lib/client/core';
import {getSandboxStatus} from '@/lib/client/handle';
import {type Handle, SandboxStatus} from '@/lib/rebalancer-explorer-types';
import {SANDBOX_UNLOADED} from '@/lib/sandbox-lifecycle';

vi.mock('@/lib/client/handle', () => ({getSandboxStatus: vi.fn()}));

const handle: Handle = {
  manifoldId: 'test-bundle',
  host: '::1',
  port: 1234,
  taskId: 4,
};

const UNLOADED_ERROR = 'std::runtime_error: key test-bundle does not exist';

function post(execute: () => Promise<unknown>) {
  const route = createHandleRoute<{handle?: Partial<Handle>}>({
    validate: () => null,
    execute,
  });
  return route(
    new NextRequest('http://localhost/api/rebalancer/test', {
      method: 'POST',
      body: JSON.stringify({handle}),
    }),
  );
}

function failWith(message: string) {
  return () =>
    Promise.reject(
      new RebalancerExplorerBackendError('getDataV2', new Error(message)),
    );
}

beforeEach(() => {
  vi.mocked(getSandboxStatus).mockReset();
});

describe('createHandleRoute', () => {
  it('returns the result', async () => {
    const response = await post(() => Promise.resolve({rows: []}));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({rows: []});
    expect(getSandboxStatus).not.toHaveBeenCalled();
  });

  it.each([SandboxStatus.NOT_LOADED, SandboxStatus.LOADING])(
    'answers 410 when the server has the sandbox in status %s',
    async status => {
      vi.mocked(getSandboxStatus).mockResolvedValue({status});

      const response = await post(failWith(UNLOADED_ERROR));

      expect(response.status).toBe(410);
      await expect(response.json()).resolves.toEqual({
        error: UNLOADED_ERROR,
        code: SANDBOX_UNLOADED,
      });
      expect(getSandboxStatus).toHaveBeenCalledWith(handle, undefined, 5000);
    },
  );

  it('answers 500 when the sandbox is still loaded', async () => {
    vi.mocked(getSandboxStatus).mockResolvedValue({
      status: SandboxStatus.LOADED,
    });

    const response = await post(failWith('bad column'));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({error: 'bad column'});
  });

  it('answers 500 when the sandbox status is unknown', async () => {
    vi.mocked(getSandboxStatus).mockRejectedValue(new Error('unreachable'));

    const response = await post(failWith('connection refused'));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'connection refused',
    });
  });
});
