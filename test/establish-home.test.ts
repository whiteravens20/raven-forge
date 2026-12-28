// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppHome } from '../src/core/config/app-home';

const DATA_DIR_ENV = 'RAVENFORGE_DATA_DIR';
const BROWSER_CACHE_BYTES = 32 * 1024 * 1024;

const { calls, state } = vi.hoisted(() => ({
  calls: [] as string[],
  state: {
    appData: '',
    home: { dir: '', browserDir: '' } as AppHome,
    root: '',
  },
}));

const mocks = vi.hoisted(() => ({
  getPath: vi.fn((name: string) => {
    calls.push(`getPath ${name}`);
    return state.appData;
  }),
  setPath: vi.fn((name: string, _value: string) => {
    calls.push(`setPath ${name}`);
  }),
  appendSwitch: vi.fn((name: string, _value: string) => {
    calls.push(`appendSwitch ${name}`);
  }),
  resolveAppHome: vi.fn(
    (_appData: string, _envRoot: string | undefined, _platform: NodeJS.Platform) => {
      calls.push('resolveAppHome');
      return state.home;
    },
  ),
  keepHomeToOwner: vi.fn((_dir: string, _platform: NodeJS.Platform) => {
    calls.push('keepHomeToOwner');
  }),
  fileBrowserDataAway: vi.fn((_home: AppHome) => {
    calls.push('fileBrowserDataAway');
  }),
  dataRoot: vi.fn(() => {
    calls.push('dataRoot');
    return state.root;
  }),
  recoverInterruptedMove: vi.fn((_root: string) => {
    calls.push('recoverInterruptedMove');
  }),
  carryDiagnostics: vi.fn((_homeDir: string, _rootDir: string) => {
    calls.push('carryDiagnostics');
  }),
}));

vi.mock('electron', () => ({
  app: {
    getPath: mocks.getPath,
    setPath: mocks.setPath,
    commandLine: { appendSwitch: mocks.appendSwitch },
  },
  dialog: {},
}));

vi.mock('../src/core/config/app-home', () => ({
  canHoldLinks: vi.fn(),
  carryDiagnostics: mocks.carryDiagnostics,
  fileBrowserDataAway: mocks.fileBrowserDataAway,
  keepHomeToOwner: mocks.keepHomeToOwner,
  resolveAppHome: mocks.resolveAppHome,
}));

vi.mock('../src/core/config/data-root', () => ({
  DATA_DIR_ENV,
  dataRoot: mocks.dataRoot,
}));

vi.mock('../src/core/config/data-root-move', () => ({
  recoverInterruptedMove: mocks.recoverInterruptedMove,
}));

vi.mock('../src/core/config/paths', () => ({ paths: {} }));
vi.mock('../src/main/logger', () => ({ initLogger: vi.fn(), log: {} }));

const { establishAppHome, settleData } = await import('../src/main/home');

const savedDataDir = process.env[DATA_DIR_ENV];

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  delete process.env[DATA_DIR_ENV];

  const appData = path.resolve('tmp-raven-forge', 'appData');
  const homeDir = path.join(appData, 'raven-forge-launcher');
  state.appData = appData;
  state.home = { dir: homeDir, browserDir: path.join(homeDir, 'browser') };
  state.root = path.resolve('tmp-raven-forge', 'dataRoot');
});

afterEach(() => {
  if (savedDataDir === undefined) delete process.env[DATA_DIR_ENV];
  else process.env[DATA_DIR_ENV] = savedDataDir;
});

describe('establishAppHome', () => {
  it('returns the home resolved from appData, RAVENFORGE_DATA_DIR and the platform', () => {
    const customDir = path.resolve('tmp-raven-forge', 'portable');
    process.env[DATA_DIR_ENV] = customDir;
    const expected: AppHome = { dir: customDir, browserDir: path.join(customDir, 'browser') };
    state.home = expected;

    const result = establishAppHome();

    expect(mocks.getPath).toHaveBeenCalledWith('appData');
    expect(mocks.resolveAppHome).toHaveBeenCalledWith(state.appData, customDir, process.platform);
    expect(result).toBe(expected);
  });

  it('closes the home directory to other accounts when it sits directly under appData', () => {
    const unnormalizedAppData = path.join(
      path.resolve('tmp-raven-forge'),
      'nested',
      '..',
      'appData',
    );
    const homeDir = path.join(path.resolve(unnormalizedAppData), 'raven-forge-launcher');
    state.appData = unnormalizedAppData;
    state.home = { dir: homeDir, browserDir: path.join(homeDir, 'browser') };

    establishAppHome();

    expect(mocks.keepHomeToOwner).toHaveBeenCalledTimes(1);
    expect(mocks.keepHomeToOwner).toHaveBeenCalledWith(homeDir, process.platform);
  });

  it('leaves permissions alone when the home directory is not directly under appData', () => {
    const portableDir = path.resolve('tmp-raven-forge', 'portable', 'data');
    state.home = { dir: portableDir, browserDir: path.join(portableDir, 'browser') };

    establishAppHome();

    expect(mocks.keepHomeToOwner).not.toHaveBeenCalled();
  });

  it('points userData, sessionData and crashDumps at the settled home and files browser data away', () => {
    establishAppHome();

    expect(mocks.fileBrowserDataAway).toHaveBeenCalledTimes(1);
    expect(mocks.fileBrowserDataAway).toHaveBeenCalledWith(state.home);
    expect(mocks.setPath.mock.calls).toEqual([
      ['userData', state.home.dir],
      ['sessionData', state.home.browserDir],
      ['crashDumps', path.join(state.home.browserDir, 'Crashpad')],
    ]);
  });

  it('leaves sessionData, crashDumps and browser files alone when the legacy home is in use', () => {
    const legacyDir = path.join(state.appData, 'Raven Forge Launcher');
    state.home = { dir: legacyDir, browserDir: legacyDir, legacyInUse: legacyDir };

    establishAppHome();

    expect(mocks.fileBrowserDataAway).not.toHaveBeenCalled();
    expect(mocks.setPath.mock.calls).toEqual([['userData', legacyDir]]);
  });

  it('caps the embedded browser disk cache at 32 MiB', () => {
    establishAppHome();

    expect(mocks.appendSwitch).toHaveBeenCalledTimes(1);
    expect(mocks.appendSwitch).toHaveBeenCalledWith('disk-cache-size', String(BROWSER_CACHE_BYTES));
  });

  it('performs the startup steps in order', () => {
    establishAppHome();

    expect(calls).toEqual([
      'getPath appData',
      'resolveAppHome',
      'keepHomeToOwner',
      'setPath userData',
      'fileBrowserDataAway',
      'setPath sessionData',
      'setPath crashDumps',
      'appendSwitch disk-cache-size',
    ]);
  });
});

describe('settleData', () => {
  it('recovers an interrupted move, then carries the diagnostics to the data root', () => {
    settleData(state.home);

    expect(calls).toEqual(['dataRoot', 'recoverInterruptedMove', 'carryDiagnostics']);
    expect(mocks.recoverInterruptedMove).toHaveBeenCalledWith(state.root);
    expect(mocks.carryDiagnostics).toHaveBeenCalledWith(state.home.dir, state.root);
  });
});
