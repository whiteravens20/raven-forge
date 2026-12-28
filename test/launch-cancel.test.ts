// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../src/shared/ipc-types';

let tmpDir = '';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.0.0',
    quit: vi.fn(),
  },
}));

const spawn = vi.fn(() => {
  const child = new EventEmitter() as EventEmitter & {
    stdout: null;
    stderr: null;
    pid: number;
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdout = null;
  child.stderr = null;
  child.pid = 12345;
  child.kill = vi.fn();
  return child;
});

vi.mock('node:child_process', () => ({
  spawn: (...args: unknown[]) => spawn(...(args as [])),
  execFile: vi.fn(),
}));

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

vi.mock('../src/core/config/paths', () => ({
  paths: {
    get cacheDir() {
      return path.join(tmpDir, 'cache');
    },
    get librariesDir() {
      return path.join(tmpDir, 'cache', 'libraries');
    },
    profileDir: (id: string) => path.join(tmpDir, 'profiles', id),
    profileGameDir: (id: string) => path.join(tmpDir, 'profiles', id, 'game'),
  },
}));

const windowSend = vi.fn();
vi.mock('../src/main/window', () => ({
  getMainWindow: () => ({
    webContents: { send: windowSend },
    isVisible: () => true,
    hide: vi.fn(),
    minimize: vi.fn(),
    show: vi.fn(),
  }),
}));

vi.mock('../src/core/config/settings-manager', () => ({
  getSettings: vi.fn(async () => ({
    offlineMode: false,
    discordRichPresence: false,
    launcherBehaviorOnLaunch: 'keep-open',
    downloadConcurrency: 4,
  })),
}));

const getMinecraftAccessToken = vi.fn<(accountId: string) => Promise<string>>();
vi.mock('../src/core/auth/microsoft-auth', () => ({
  getAuthState: vi.fn(async () => ({
    activeAccountId: 'acct-1',
    accounts: [
      {
        id: 'acct-1',
        type: 'microsoft',
        username: 'Steve',
        uuid: '00000000-0000-0000-0000-000000000001',
      },
    ],
  })),
  getMinecraftAccessToken: (accountId: string) => getMinecraftAccessToken(accountId),
}));

const profile: Profile = {
  id: 'p1',
  name: 'Survival',
  minecraftVersion: '1.21.1',
  modLoader: 'vanilla',
  allocatedRamMb: 4096,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

vi.mock('../src/core/profiles/profile-manager', () => ({
  getProfile: vi.fn(async (id: string) => (id === profile.id ? profile : null)),
  recordPlaySession: vi.fn(),
  updateProfile: vi.fn(async (_id: string, updates: Partial<Profile>) => ({
    ...profile,
    ...updates,
  })),
}));

vi.mock('../src/core/discord/rich-presence', () => ({
  setGamePresence: vi.fn(),
  clearGamePresence: vi.fn(),
}));

vi.mock('../src/core/mods/mod-sync', () => ({
  syncManifest: vi.fn(),
}));

vi.mock('../src/core/java/java-manager', () => ({
  ensureJavaVersion: vi.fn(async () => ({
    version: 21,
    path: '/usr/bin/java',
    vendor: 'Adoptium Temurin',
  })),
  resolveChosenJava: vi.fn(),
}));

vi.mock('../src/core/modloader/loader-manager', () => ({
  installLoader: vi.fn(),
  isLoaderInstalled: vi.fn(async () => true),
  loaderBuildStarts: vi.fn(async () => undefined),
  resolveDefaultLoaderVersion: vi.fn(),
}));

const vanillaMeta = {
  id: '1.21.1',
  type: 'release',
  mainClass: 'net.minecraft.client.main.Main',
  assetIndex: {
    id: '17',
    sha1: '0'.repeat(40),
    size: 1,
    totalSize: 1,
    url: 'https://example.invalid/index.json',
  },
  downloads: {
    client: { sha1: '1'.repeat(40), size: 1, url: 'https://example.invalid/client.jar' },
  },
  libraries: [],
  arguments: {
    jvm: [],
    game: ['--accessToken', '${auth_access_token}'],
  },
  javaVersion: { component: 'java-runtime-delta', majorVersion: 21 },
};

vi.mock('../src/core/modloader/loader-profile', () => ({
  resolveLaunchMeta: vi.fn(async () => vanillaMeta),
}));

vi.mock('../src/core/minecraft/version-manifest', () => ({
  getVersionMeta: vi.fn(async () => vanillaMeta),
}));

vi.mock('../src/core/minecraft/asset-downloader', () => ({
  ensureClientJar: vi.fn(async () => '/cache/versions/1.21.1/1.21.1.jar'),
  ensureLibraries: vi.fn(async () => []),
  ensureAssets: vi.fn(async () => '/cache/assets'),
}));

vi.mock('../src/core/util/progress', () => ({
  withProgress: <T>(fn: () => Promise<T>) => fn(),
}));

vi.mock('../src/core/util/machine-memory', () => ({
  machineMemoryMb: () => 16384,
}));

vi.mock('../src/core/diagnostics/crash-report', () => ({
  isShutdownWatchdogCrash: vi.fn(() => false),
  readMinecraftCrash: vi.fn(async () => null),
  redactTokens: (line: string) => line,
  writeCrashReport: vi.fn(async () => null),
}));

vi.mock('../src/core/minecraft/log4j-config', () => ({
  log4jConfigArgument: vi.fn(async () => null),
}));

vi.mock('../src/core/minecraft/options-file', () => ({
  applyProfileOptions: vi.fn(async () => undefined),
  languageCodeFor: vi.fn(() => undefined),
}));

const { launchGame } = await import('../src/core/minecraft/game-launcher');
const { beginJob } = await import('../src/core/util/cancellation');

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-launch-cancel-'));
  spawn.mockClear();
  windowSend.mockClear();
  getMinecraftAccessToken.mockReset();
});

afterEach(async () => {
  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true });
    tmpDir = '';
  }
});

describe('runLaunch cancellation after downloads', () => {
  it('does not spawn the game or emit game:started when cancelled during token refresh', async () => {
    const tokenEntered = deferred<void>();
    const tokenRelease = deferred<string>();

    getMinecraftAccessToken.mockImplementation(() => {
      tokenEntered.resolve();
      return tokenRelease.promise;
    });

    const launchPromise = launchGame({ profileId: profile.id });
    await tokenEntered.promise;

    // Abort the active launch job while getMinecraftAccessToken is awaiting.
    beginJob(profile.id);
    tokenRelease.resolve('fresh-access-token');

    await launchPromise;

    expect(spawn).not.toHaveBeenCalled();
    expect(windowSend).not.toHaveBeenCalledWith('game:started', profile.id);
  });

  it('spawns the game and emits game:started when not cancelled', async () => {
    getMinecraftAccessToken.mockResolvedValue('fresh-access-token');

    await launchGame({ profileId: profile.id });

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(windowSend).toHaveBeenCalledWith('game:started', profile.id);
  });
});
