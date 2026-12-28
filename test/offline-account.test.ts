// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AuthState, MinecraftAccount } from '../src/shared/ipc-types';
import { offlineUuid } from '../src/core/auth/offline-uuid';

const { saved, sent, infoLogs, saveControl, authState } = vi.hoisted(() => ({
  saved: [] as Array<{
    account: MinecraftAccount;
    refreshToken?: string;
    mcSession?: unknown;
  }>,
  sent: [] as Array<{ channel: string; payload: unknown }>,
  infoLogs: [] as string[],
  saveControl: { pending: null as Promise<void> | null },
  authState: { current: { accounts: [], activeAccountId: null } as AuthState },
}));

vi.mock('electron', () => ({
  BrowserWindow: class {},
  session: { defaultSession: { clearData: async () => {} } },
}));
vi.mock('../src/main/logger', () => ({
  log: {
    info: (message: string) => {
      infoLogs.push(message);
    },
    warn: () => {},
    error: () => {},
    debug: () => {},
  },
}));
vi.mock('../src/main/window', () => ({
  getMainWindow: () => ({
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload });
      },
    },
  }),
}));
vi.mock('../src/core/auth/token-store', () => ({
  saveAccount: async (account: MinecraftAccount, refreshToken?: string, mcSession?: unknown) => {
    if (saveControl.pending) {
      await saveControl.pending;
    }
    saved.push({ account, refreshToken, mcSession });
  },
  removeAccount: async () => {},
  setActiveAccountId: async () => {},
  getRefreshToken: async () => undefined,
  getAccount: async () => undefined,
  getMcSession: async () => undefined,
  getAuthState: async () => authState.current,
}));

const { loginOffline } = await import('../src/core/auth/microsoft-auth');

beforeEach(() => {
  saved.length = 0;
  sent.length = 0;
  infoLogs.length = 0;
  saveControl.pending = null;
  authState.current = { accounts: [], activeAccountId: null };
});

describe('loginOffline', () => {
  it('rejects an empty username', async () => {
    await expect(loginOffline('')).rejects.toThrow('Username must be 1–16 characters');
  });

  it('rejects a username longer than 16 characters', async () => {
    await expect(loginOffline('a'.repeat(17))).rejects.toThrow('Username must be 1–16 characters');
  });

  it('rejects a username containing disallowed characters', async () => {
    await expect(loginOffline('bad-name')).rejects.toThrow(
      'Username can only contain letters, numbers, and underscores',
    );
  });

  it('does not save the account when validation fails', async () => {
    await expect(loginOffline('bad-name')).rejects.toThrow();
    expect(saved).toEqual([]);
  });

  it('accepts a 1-character username', async () => {
    const account = await loginOffline('a');
    expect(account.username).toBe('a');
  });

  it('accepts a 16-character username', async () => {
    const name = 'a'.repeat(16);
    const account = await loginOffline(name);
    expect(account.username).toBe(name);
  });

  it('returns an offline account with the expected fields and deterministic offline UUID', async () => {
    const account = await loginOffline('Raven_01');
    expect(account).toEqual({
      id: expect.stringMatching(
        /^offline-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      ),
      uuid: offlineUuid('Raven_01'),
      username: 'Raven_01',
      type: 'offline',
    });
  });

  it('awaits saveAccount with the created account before resolving', async () => {
    let releaseSave!: () => void;
    saveControl.pending = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });

    let resolved = false;
    const loginPromise = loginOffline('RavenPlayer').then((account) => {
      resolved = true;
      return account;
    });

    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(saved).toEqual([]);

    releaseSave();
    const account = await loginPromise;
    expect(saved).toEqual([{ account, refreshToken: undefined, mcSession: undefined }]);
  });

  it('pushes the auth state to the main window after saving', async () => {
    const expectedState: AuthState = {
      accounts: [
        {
          id: 'offline-1',
          uuid: offlineUuid('RavenPlayer'),
          username: 'RavenPlayer',
          type: 'offline',
        },
      ],
      activeAccountId: 'offline-1',
    };
    authState.current = expectedState;

    await loginOffline('RavenPlayer');
    await Promise.resolve();
    await Promise.resolve();

    expect(sent).toEqual([{ channel: 'auth:state-changed', payload: expectedState }]);
  });

  it('logs the created offline account username', async () => {
    await loginOffline('RavenPlayer');
    expect(infoLogs).toEqual(['Created offline account: RavenPlayer']);
  });
});
