// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  MC_AUTH_URL,
  MC_PROFILE_URL,
  MS_AUTH_BASE,
  XBOX_AUTH_URL,
  XSTS_AUTH_URL,
} from '../src/shared/constants';

/**
 * A session that is renewed at a launch, and the player who logs out meanwhile.
 *
 * Renewing takes five requests one after another, and the accounts page is open
 * all that time. What comes back at the end belongs to an account that may be
 * gone by then.
 */

let root: string;
let keychain: Map<string, string>;

vi.mock('electron', () => ({
  app: { getPath: () => root, isPackaged: false },
  session: { defaultSession: { clearData: async () => {} } },
}));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/core/auth/secret-store', () => ({
  setSecret: async (key: string, value: string) => {
    keychain.set(key, value);
    return true;
  },
  getSecret: async (key: string) => keychain.get(key),
  deleteSecret: async (key: string) => keychain.delete(key),
}));

let auth: typeof import('../src/core/auth/microsoft-auth');

/** What each of the services answers. */
const ANSWERS: Record<string, unknown> = {
  [`${MS_AUTH_BASE}/token`]: {
    access_token: 'ms',
    refresh_token: 'the new refresh token',
    expires_in: 3600,
  },
  [XBOX_AUTH_URL]: { Token: 'xbl', DisplayClaims: { xui: [{ uhs: 'hash' }] } },
  [XSTS_AUTH_URL]: { Token: 'xsts' },
  [MC_AUTH_URL]: { access_token: 'the new session', token_type: 'Bearer', expires_in: 86400 },
  [MC_PROFILE_URL]: { id: 'a1', name: 'RavenPlayer' },
};

/** Have the services answer, `before` the answer of each being waited for. */
function serving(before: (url: string) => Promise<void> = async () => {}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      await before(url);
      return Response.json(ANSWERS[url]);
    }),
  );
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-renew-'));
  process.env.RAVENFORGE_DATA_DIR = root;
  keychain = new Map();
  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  auth = await import('../src/core/auth/microsoft-auth');

  // Signed in some days ago, so the session has run out since.
  const { saveAccount } = await import('../src/core/auth/token-store');
  await saveAccount(
    { id: 'a1', uuid: 'a1', username: 'RavenPlayer', type: 'microsoft' },
    'the old refresh token',
    { accessToken: 'the old session', expiresAt: Date.now() - 1000 },
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.RAVENFORGE_DATA_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

describe('an account whose session is being renewed', () => {
  it('stays logged out when that happens while its session is being renewed', async () => {
    let goOn = () => {};
    const loggedOut = new Promise<void>((resolve) => (goOn = resolve));
    const asked = new Promise<void>((resolve) => {
      serving(async (url) => {
        if (url !== XBOX_AUTH_URL) return;
        resolve();
        await loggedOut;
      });
    });

    // Whether the launch is then refused is not the question here.
    const launch = auth.getMinecraftAccessToken('a1').catch(() => undefined);
    await asked;
    await auth.logoutAccount('a1');
    goOn();
    await launch;

    expect(await auth.getAuthState()).toMatchObject({ accounts: [], activeAccountId: null });
    expect([...keychain.values()]).toEqual([]);
  });

  it('gets the new session when nobody logs it out', async () => {
    serving();

    expect(await auth.getMinecraftAccessToken('a1')).toBe('the new session');

    expect((await auth.getAuthState()).accounts.map((account) => account.id)).toEqual(['a1']);
    expect([...keychain.values()].sort()).toEqual(['the new refresh token', 'the new session']);
  });
});
