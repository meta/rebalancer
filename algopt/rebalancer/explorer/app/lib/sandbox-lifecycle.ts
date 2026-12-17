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
 * What the app does when the server unloads a run's sandbox.
 *
 * The service unloads a sandbox after an hour without calls, and a restart
 * unloads all of them, so a tab can outlive its sandbox. Every call with the
 * old handle then fails until the handle is resolved again, which loads the
 * sandbox again:
 *
 * - API routes answer those calls with HTTP 410 and `SANDBOX_UNLOADED`.
 * - The browser API layer reports the call's handle to `onSandboxUnloaded`
 *   listeners. `RebalancerHandleProvider` listens and resolves a new handle.
 * - Reads cached for one sandbox load live in `createSandboxCache` caches,
 *   which the provider empties for every new handle: a reloaded sandbox
 *   numbers its expressions anew.
 */

import type {Handle} from './rebalancer-explorer-types';

/** `code` of the HTTP 410 error an API route returns for an unloaded sandbox. */
export const SANDBOX_UNLOADED = 'SANDBOX_UNLOADED';

export class SandboxUnloadedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxUnloadedError';
  }
}

type SandboxUnloadedListener = (handle: Handle) => void;

const listeners = new Set<SandboxUnloadedListener>();

/**
 * Calls `listener` with the handle of every call that found its sandbox
 * unloaded. Returns the unsubscribe function.
 */
export function onSandboxUnloaded(
  listener: SandboxUnloadedListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reportSandboxUnloaded(handle: Handle): void {
  for (const listener of listeners) {
    listener(handle);
  }
}

const sandboxCaches: Array<Map<string, unknown>> = [];

/** A cache of reads from one sandbox load, emptied by `clearSandboxCaches`. */
export function createSandboxCache<V>(): Map<string, V> {
  const cache = new Map<string, V>();
  sandboxCaches.push(cache);
  return cache;
}

export function clearSandboxCaches(): void {
  for (const cache of sandboxCaches) {
    cache.clear();
  }
}
