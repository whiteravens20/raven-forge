// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The launcher started a second time while the first one is moving its data.
 *
 * A lock settles which of the two runs, and the one that does not get it closes. A start
 * that finds a move half done puts it back, and here it is not half done: the first
 * launcher is still at it.
 */

const { state, places } = vi.hoisted(() => ({
  state: { gotTheLock: false },
  places: new Map<string, string>(),
}));

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => places.get(name),
    setPath: (name: string, value: string) => places.set(name, value),
    commandLine: { appendSwitch: () => {}, removeSwitch: () => {} },
    requestSingleInstanceLock: () => state.gotTheLock,
    whenReady: () => new Promise(() => {}),
    on: () => {},
    quit: () => {},
  },
  dialog: {},
  BrowserWindow: class {},
  Menu: {},
  session: {},
}));

vi.mock('../src/main/logger', () => ({
  initLogger: () => {},
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/minecraft/game-launcher', () => ({ isLaunchInProgress: () => false }));
vi.mock('../src/core/config/program-location', () => ({ installerFolder: () => null }));
vi.mock('../src/main/window', () => ({ createMainWindow: () => {}, getMainWindow: () => null }));
vi.mock('../src/main/security', () => ({
  installContentSecurityPolicy: () => {},
  installPermissionPolicy: () => {},
  refuseRemoteDebugging: () => {},
}));
vi.mock('../src/main/ipc-handlers', () => ({
  holdHandlersUntil: () => {},
  registerAllIpcHandlers: () => {},
}));
vi.mock('../src/main/init', () => ({ ensureDataDirectories: () => Promise.resolve() }));
vi.mock('../src/core/config/settings-manager', () => ({ loadSettings: () => Promise.resolve({}) }));
vi.mock('../src/core/net/proxy', () => ({
  applyProxySettings: () => Promise.resolve(),
  proxyCredentialsFor: () => null,
}));
vi.mock('../src/core/updater/launcher-updater', () => ({
  initUpdater: () => {},
  checkForUpdatesAtStart: () => Promise.resolve(),
}));
vi.mock('../src/core/mods/mod-sync', () => ({
  checkAllProfilesForPackUpdates: () => Promise.resolve(),
}));

const world = path.join('profiles', 'p1', '.minecraft', 'saves', 'World', 'level.dat');
const marker = '.raven-forge-moving';

let tmp: string;
let home: string;
let target: string;

/** The main script, as it runs when the launcher is started. */
async function start(): Promise<void> {
  vi.resetModules();
  await import('../src/main/index');
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-second-'));
  vi.stubEnv('RAVENFORGE_DATA_DIR', undefined);
  places.clear();
  places.set('appData', tmp);
  home = path.join(tmp, 'raven-forge-launcher');
  target = path.join(tmp, 'games');

  // The profiles are across already, and the rest is still where it was.
  await fs.mkdir(path.dirname(path.join(target, world)), { recursive: true });
  await fs.writeFile(path.join(target, world), 'a world');
  await fs.writeFile(path.join(target, marker), `from ${home}\n`);
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(path.join(home, 'profiles.json'), '[{"id":"p1"}]');
  await fs.writeFile(path.join(home, marker), `to ${target}\n`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('a start that finds a move half done', () => {
  it('leaves it alone when another launcher is running', async () => {
    state.gotTheLock = false;

    await start();

    await expect(fs.readFile(path.join(target, world), 'utf-8')).resolves.toBe('a world');
    await expect(fs.readFile(path.join(home, marker), 'utf-8')).resolves.toContain(target);
  });

  it('puts it back when it is the only one', async () => {
    state.gotTheLock = true;

    await start();

    await expect(fs.readFile(path.join(home, world), 'utf-8')).resolves.toBe('a world');
  });
});
