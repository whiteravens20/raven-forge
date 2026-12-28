// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installRendererApi } from './helpers/renderer-api';

/**
 * How the credentials are kept, when that changes while the launcher is open.
 *
 * A session is renewed at a launch, and the keychain can refuse the new token:
 * it is locked, or the token is too long for it. The token then lies in a plain
 * file, and the main process says so in the same message as the accounts.
 */

let api: ReturnType<typeof installRendererApi>;

const accounts = { accounts: [{ id: 'a' }], activeAccountId: 'a' };
const inAFile = { credentialsInPlaintext: true, credentialsFile: '/data/auth.json' };

async function storeThatRead(kept: object) {
  api.call('auth', 'getState').mockResolvedValue({ success: true, data: { ...accounts, ...kept } });
  const { useAuthStore } = await import('../src/renderer/stores/auth-store');
  await useAuthStore.getState().load();
  return useAuthStore;
}

beforeEach(() => {
  vi.resetModules();
  api = installRendererApi();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('what the accounts page is told of the credentials', () => {
  it('says that they are in a plain file once a renewal has put them there', async () => {
    const store = await storeThatRead({ credentialsInPlaintext: false });

    api.emit('auth:state-changed', { ...accounts, ...inAFile });

    expect(store.getState()).toMatchObject(inAFile);
  });

  it('stops saying so once they are back in the keychain', async () => {
    const store = await storeThatRead(inAFile);

    api.emit('auth:state-changed', { ...accounts, credentialsInPlaintext: false });

    expect(store.getState().credentialsInPlaintext).toBe(false);
  });
});
