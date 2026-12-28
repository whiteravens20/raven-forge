// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { MinecraftAccount } from '../src/shared/ipc-types';

/**
 * A keychain that takes one token and refuses the next, as the Windows
 * Credential Manager does: it keeps 2560 bytes under a name and not one more.
 */

const LIMIT = 2560;
let root: string;
let keychain: Map<string, string>;

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/auth/secret-store', () => ({
  setSecret: async (key: string, value: string) => {
    if (Buffer.byteLength(value) > LIMIT) return false;
    keychain.set(key, value);
    return true;
  },
  getSecret: async (key: string) => keychain.get(key) ?? null,
  deleteSecret: async (key: string) => void keychain.delete(key),
}));

async function loadStore(): Promise<typeof import('../src/core/auth/token-store')> {
  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  return import('../src/core/auth/token-store');
}

const account: MinecraftAccount = { id: 'a1', username: 'a1', uuid: 'a1', type: 'microsoft' };
const tooLong = (name: string) => name.padEnd(LIMIT + 1, '.');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-refused-'));
  process.env.RAVENFORGE_DATA_DIR = root;
  keychain = new Map();
});

afterEach(async () => {
  delete process.env.RAVENFORGE_DATA_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

describe('a keychain that has the last token and refuses the next', () => {
  it('hands back the refresh token that was saved last', async () => {
    const store = await loadStore();
    await store.saveAccount(account, 'the first token');

    await store.saveAccount(account, tooLong('the second token'));

    expect(await store.getRefreshToken('a1')).toBe(tooLong('the second token'));
  });

  it('hands back the session that was saved last', async () => {
    const store = await loadStore();
    const now = Date.now();
    await store.saveAccount(account, undefined, {
      accessToken: 'the first session',
      expiresAt: now,
    });

    const next = { accessToken: tooLong('the second session'), expiresAt: now + 86_400_000 };
    await store.saveAccount(account, undefined, next);

    expect(await store.getMcSession('a1')).toEqual(next);
  });
});
