// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { MS_AUTH_BASE } from '../src/shared/constants';
import { CancelledError } from '../src/core/util/cancellation';

const TEST_CLIENT_ID = 'test-azure-client-id';
const MS_REDIRECT_URI = 'https://login.microsoftonline.com/common/oauth2/nativeclient';
const MS_SCOPES = 'XboxLive.signin offline_access';

const originalClientId = process.env.RAVENFORGE_CLIENT_ID;
process.env.RAVENFORGE_CLIENT_ID = TEST_CLIENT_ID;

interface MockWindowRecord {
  options: Record<string, unknown>;
  loadedUrl: string | null;
  closeCalls: number;
  windowOpenHandler: ((details: unknown) => unknown) | null;
  emitWebContents: (event: string, url: string) => void;
  emitWindow: (event: string) => void;
}

const { createdWindows } = vi.hoisted(() => ({
  createdWindows: [] as MockWindowRecord[],
}));

vi.mock('electron', () => ({
  BrowserWindow: class {
    options: Record<string, unknown>;
    loadedUrl: string | null = null;
    closeCalls = 0;
    windowOpenHandler: ((details: unknown) => unknown) | null = null;
    private webContentsListeners = new Map<string, Array<(event: unknown, url: string) => void>>();
    private windowListeners = new Map<string, Array<() => void>>();

    webContents = {
      setWindowOpenHandler: (handler: (details: unknown) => unknown) => {
        this.windowOpenHandler = handler;
      },
      on: (event: string, listener: (event: unknown, url: string) => void) => {
        const list = this.webContentsListeners.get(event) ?? [];
        list.push(listener);
        this.webContentsListeners.set(event, list);
      },
    };

    constructor(options: Record<string, unknown>) {
      this.options = options;
      createdWindows.push(this);
    }

    loadURL(url: string) {
      this.loadedUrl = url;
      return Promise.resolve();
    }

    on(event: string, listener: () => void) {
      const list = this.windowListeners.get(event) ?? [];
      list.push(listener);
      this.windowListeners.set(event, list);
    }

    close() {
      this.closeCalls += 1;
    }

    emitWebContents(event: string, url: string) {
      for (const listener of this.webContentsListeners.get(event) ?? []) {
        listener({}, url);
      }
    }

    emitWindow(event: string) {
      for (const listener of this.windowListeners.get(event) ?? []) {
        listener();
      }
    }
  },
  session: {
    defaultSession: {
      clearData: async () => {},
    },
  },
}));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/core/auth/token-store', () => ({
  getAccount: async () => undefined,
  removeAccount: async () => {},
  saveAccount: async () => {},
  setActiveAccountId: async () => {},
  getRefreshToken: async () => undefined,
  getMcSession: async () => undefined,
  getAuthState: async () => ({ accounts: [], activeAccountId: null }),
}));

const { loginMicrosoft } = await import('../src/core/auth/microsoft-auth');

function sha256Base64Url(input: string): string {
  return crypto.createHash('sha256').update(input).digest('base64url');
}

function getOnlyWindow(): MockWindowRecord {
  expect(createdWindows).toHaveLength(1);
  return createdWindows[0];
}

function getLoadedAuthUrl(win: MockWindowRecord): URL {
  expect(win.loadedUrl).not.toBeNull();
  return new URL(win.loadedUrl!);
}

beforeEach(() => {
  createdWindows.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  if (originalClientId === undefined) {
    delete process.env.RAVENFORGE_CLIENT_ID;
  } else {
    process.env.RAVENFORGE_CLIENT_ID = originalClientId;
  }
});

describe('getMsAuthCode', () => {
  it('opens a locked-down BrowserWindow with the expected dimensions and webPreferences', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();

    expect(win.options).toEqual({
      width: 520,
      height: 700,
      show: true,
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    win.emitWindow('closed');
    await expect(flow).rejects.toThrow(CancelledError);
  });

  it('denies all popup windows opened from the sign-in page', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();

    expect(win.windowOpenHandler).not.toBeNull();
    expect(win.windowOpenHandler!({ url: 'https://example.com' })).toEqual({ action: 'deny' });

    win.emitWindow('closed');
    await expect(flow).rejects.toThrow(CancelledError);
  });

  it('loads the Microsoft authorize URL with OAuth, redirect, scope, state, and PKCE S256 parameters', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();
    const authUrl = getLoadedAuthUrl(win);

    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(`${MS_AUTH_BASE}/authorize`);
    expect(authUrl.searchParams.get('client_id')).toBe(TEST_CLIENT_ID);
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('redirect_uri')).toBe(MS_REDIRECT_URI);
    expect(authUrl.searchParams.get('scope')).toBe(MS_SCOPES);
    expect(authUrl.searchParams.get('prompt')).toBe('select_account');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrl.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(authUrl.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);

    win.emitWindow('closed');
    await expect(flow).rejects.toThrow(CancelledError);
  });

  it.each(['will-redirect', 'will-navigate'] as const)(
    'resolves with the code and matching PKCE verifier on %s and closes the window',
    async (eventName) => {
      let capturedBody: URLSearchParams | undefined;
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        expect(url).toBe(`${MS_AUTH_BASE}/token`);
        capturedBody = init?.body as URLSearchParams;
        return new Response('stop-after-token-exchange', { status: 500 });
      });

      const flow = loginMicrosoft();
      const win = getOnlyWindow();
      const authUrl = getLoadedAuthUrl(win);
      const state = authUrl.searchParams.get('state')!;
      const challenge = authUrl.searchParams.get('code_challenge')!;

      const redirect = `${MS_REDIRECT_URI}?code=auth-code-123&state=${encodeURIComponent(state)}`;
      win.emitWebContents(eventName, redirect);

      await expect(flow).rejects.toThrow(
        'MS token exchange failed (500): stop-after-token-exchange',
      );
      expect(win.closeCalls).toBe(1);
      expect(capturedBody?.get('code')).toBe('auth-code-123');
      const verifier = capturedBody?.get('code_verifier');
      expect(verifier).toBeTruthy();
      expect(sha256Base64Url(verifier!)).toBe(challenge);
    },
  );

  it('ignores non-redirect URLs with wrong origin, wrong path, or invalid syntax even if they carry a code', async () => {
    let capturedCode: string | null = null;
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      capturedCode = (init?.body as URLSearchParams).get('code');
      return new Response('stop-after-token-exchange', { status: 500 });
    });

    const flow = loginMicrosoft();
    const win = getOnlyWindow();
    const state = getLoadedAuthUrl(win).searchParams.get('state')!;

    win.emitWebContents(
      'will-redirect',
      `https://example.com/common/oauth2/nativeclient?code=wrong-origin&state=${encodeURIComponent(state)}`,
    );
    win.emitWebContents(
      'will-navigate',
      `https://login.microsoftonline.com/common/oauth2/other?code=wrong-path&state=${encodeURIComponent(state)}`,
    );
    win.emitWebContents('will-redirect', 'not a valid url');

    expect(win.closeCalls).toBe(0);

    win.emitWebContents(
      'will-redirect',
      `${MS_REDIRECT_URI}?code=real-code&state=${encodeURIComponent(state)}`,
    );

    await expect(flow).rejects.toThrow('MS token exchange failed (500): stop-after-token-exchange');
    expect(win.closeCalls).toBe(1);
    expect(capturedCode).toBe('real-code');
  });

  it('rejects with the OAuth error and description and closes the window when the redirect carries an error', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();

    win.emitWebContents(
      'will-redirect',
      `${MS_REDIRECT_URI}?error=server_error&error_description=The+service+is+broken`,
    );

    await expect(flow).rejects.toThrow('MS Auth error: server_error — The service is broken');
    expect(win.closeCalls).toBe(1);
  });

  it('takes a refusal on Microsoft’s own page for the player changing their mind', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();

    win.emitWebContents(
      'will-redirect',
      `${MS_REDIRECT_URI}?error=access_denied&error_description=User+cancelled+login`,
    );

    await expect(flow).rejects.toThrow(CancelledError);
    expect(win.closeCalls).toBe(1);
  });

  it('rejects and closes the window when the returned state does not match the request', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();

    win.emitWebContents('will-redirect', `${MS_REDIRECT_URI}?code=auth-code-123&state=wrong-state`);

    await expect(flow).rejects.toThrow('Authorization response did not match the request');
    expect(win.closeCalls).toBe(1);
  });

  it('rejects and closes the window when the redirect matches state but carries no code', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();
    const state = getLoadedAuthUrl(win).searchParams.get('state')!;

    win.emitWebContents('will-redirect', `${MS_REDIRECT_URI}?state=${encodeURIComponent(state)}`);

    await expect(flow).rejects.toThrow('Authorization response carried no code');
    expect(win.closeCalls).toBe(1);
  });

  it('rejects with CancelledError when the sign-in window is closed by the user', async () => {
    const flow = loginMicrosoft();
    const win = getOnlyWindow();

    win.emitWindow('closed');

    await expect(flow).rejects.toSatisfy(
      (err: unknown) => err instanceof CancelledError && err.message === 'Sign-in cancelled',
    );
  });
});
