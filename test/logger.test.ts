// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const mockPaths = {
    logsDir: '/initial/data/logs',
    home: '/fake/home',
    root: '/fake/data',
  };

  const mockApp = {
    isPackaged: false,
    getVersion: vi.fn(() => '1.2.3'),
  };

  const mockLog = {
    transports: {
      file: {
        resolvePathFn: undefined as (() => string) | undefined,
        maxSize: 0,
        format: '',
      },
      console: {
        format: '',
        level: '',
      },
    },
    hooks: [] as Array<(message: { data: unknown[] }) => { data: unknown[] }>,
    functions: {
      log: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    },
    info: vi.fn(),
  };

  return { mockPaths, mockApp, mockLog };
});

vi.mock('electron-log', () => ({ default: mocks.mockLog }));
vi.mock('electron', () => ({ app: mocks.mockApp }));
vi.mock('../src/core/config/paths', () => ({ paths: mocks.mockPaths }));

import { LOG_FILE, initLogger } from '../src/main/logger';

const originalConsole = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error,
  debug: console.debug,
};

beforeEach(() => {
  mocks.mockPaths.logsDir = '/initial/data/logs';
  mocks.mockPaths.home = '/fake/home';
  mocks.mockPaths.root = '/fake/data';
  mocks.mockApp.isPackaged = false;
  mocks.mockApp.getVersion.mockReset().mockReturnValue('1.2.3');

  mocks.mockLog.transports.file.resolvePathFn = undefined;
  mocks.mockLog.transports.file.maxSize = 0;
  mocks.mockLog.transports.file.format = '';
  mocks.mockLog.transports.console.format = '';
  mocks.mockLog.transports.console.level = '';
  mocks.mockLog.hooks.length = 0;
  mocks.mockLog.info.mockReset();
  mocks.mockLog.functions.log.mockReset();
  mocks.mockLog.functions.info.mockReset();
  mocks.mockLog.functions.warn.mockReset();
  mocks.mockLog.functions.error.mockReset();
  mocks.mockLog.functions.debug.mockReset();
});

afterEach(() => {
  Object.assign(console, originalConsole);
});

describe('initLogger', () => {
  it('resolves the log file path lazily from paths.logsDir and LOG_FILE', () => {
    initLogger();

    const resolvePath = mocks.mockLog.transports.file.resolvePathFn;
    expect(resolvePath?.()).toBe(path.join('/initial/data/logs', LOG_FILE));

    mocks.mockPaths.logsDir = '/moved/data/logs';
    expect(resolvePath?.()).toBe(path.join('/moved/data/logs', LOG_FILE));
  });

  it('sets the file transport maxSize to 5 MB', () => {
    initLogger();

    expect(mocks.mockLog.transports.file.maxSize).toBe(5 * 1024 * 1024);
  });

  it('sets the file transport format string', () => {
    initLogger();

    expect(mocks.mockLog.transports.file.format).toBe(
      '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}',
    );
  });

  it('sets the console transport format string', () => {
    initLogger();

    expect(mocks.mockLog.transports.console.format).toBe('[{h}:{i}:{s}] [{level}] {text}');
  });

  it('pushes a hook that appends error causes to message data and returns the message', () => {
    initLogger();

    expect(mocks.mockLog.hooks).toHaveLength(1);
    const cause = new Error('connection refused');
    const err = new Error('request failed', { cause });
    const message = { data: ['prefix', err] };

    const result = mocks.mockLog.hooks[0](message);

    expect(result).toBe(message);
    expect(result.data[0]).toBe('prefix');
    expect(String(result.data[1])).toContain('caused by: ');
    expect(String(result.data[1])).toContain('connection refused');
  });

  it('sets console transport level to debug when app is not packaged', () => {
    mocks.mockApp.isPackaged = false;

    initLogger();

    expect(mocks.mockLog.transports.console.level).toBe('debug');
  });

  it('leaves the global console intact when app is not packaged', () => {
    mocks.mockApp.isPackaged = false;

    initLogger();

    expect(console.info).toBe(originalConsole.info);
  });

  it('sets console transport level to warn when app is packaged', () => {
    mocks.mockApp.isPackaged = true;

    initLogger();

    expect(mocks.mockLog.transports.console.level).toBe('warn');
  });

  it('replaces global console methods with log.functions when app is packaged', () => {
    mocks.mockApp.isPackaged = true;

    initLogger();

    expect(console.log).toBe(mocks.mockLog.functions.log);
    expect(console.info).toBe(mocks.mockLog.functions.info);
    expect(console.warn).toBe(mocks.mockLog.functions.warn);
    expect(console.error).toBe(mocks.mockLog.functions.error);
    expect(console.debug).toBe(mocks.mockLog.functions.debug);
  });

  it('logs the startup banner lines with version, platform, runtimes, home, and data root', () => {
    initLogger();

    expect(mocks.mockLog.info.mock.calls).toEqual([
      ['Raven Forge Launcher v1.2.3 starting...'],
      [`Platform: ${process.platform} ${process.arch}`],
      [`Electron: ${process.versions.electron}, Node: ${process.versions.node}`],
      ['Home: /fake/home'],
      ['Data: /fake/data'],
    ]);
  });
});
