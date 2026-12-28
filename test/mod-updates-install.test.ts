// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { InstalledMod } from '../src/shared/ipc-types';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';

const logInfo = vi.fn();
const logWarn = vi.fn();
const readLockFile = vi.fn<(profileId: string) => Promise<InstalledMod[]>>();
const getVersion = vi.fn<(versionId: string) => Promise<ModrinthVersion>>();
const getProjectTitle = vi.fn<(projectId: string) => Promise<string>>();
const primaryFile = vi.fn<(version: ModrinthVersion) => unknown>();
const downloadFor = vi.fn<
  (version: ModrinthVersion) => {
    url: string;
    fileName: string;
    version: string;
    hashes: { sha512: string };
  }
>();
const installResolvedMod = vi.fn();
const installRequiredDependencies = vi.fn();

vi.mock('../src/main/logger', () => ({
  log: { info: logInfo, warn: logWarn, error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../src/core/profiles/profile-manager', () => ({
  getProfile: vi.fn(),
}));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileModsDir: () => '/tmp/mods',
    profileLockFile: () => '/tmp/installed.lock',
  },
}));
vi.mock('../src/core/mods/lock-file', () => ({
  readLockFile,
  mutateLockFile: vi.fn(),
  modFilePath: vi.fn(),
}));
vi.mock('../src/core/mods/mod-sync', () => ({
  downloadFor,
  installResolvedMod,
  installRequiredDependencies,
}));
vi.mock('../src/core/mods/modrinth-api', () => ({
  latestVersionsByHash: vi.fn(),
  versionsByHash: vi.fn(),
  getVersion,
  getProjectTitle,
  primaryFile,
}));

const { updateMods } = await import('../src/core/mods/mod-updates');

function makeMod(over: Partial<InstalledMod> & { id: string }): InstalledMod {
  return {
    name: over.id,
    version: '1.0.0',
    source: 'modrinth',
    fileName: `${over.id}.jar`,
    enabled: true,
    fromManifest: false,
    ...over,
  };
}

function makeVersion(id: string, projectId: string, versionNumber = '2.0.0'): ModrinthVersion {
  return {
    id,
    project_id: projectId,
    name: `Version ${versionNumber}`,
    version_number: versionNumber,
    game_versions: ['1.21.4'],
    loaders: ['fabric'],
    files: [
      {
        hashes: { sha1: 'sha1-' + id, sha512: 'sha512-' + id },
        url: `https://cdn.example/${id}.jar`,
        filename: `${id}.jar`,
        primary: true,
        size: 123,
      },
    ],
    dependencies: [],
  };
}

function makeDownload(version: ModrinthVersion) {
  return {
    url: version.files[0].url,
    fileName: version.files[0].filename,
    version: version.version_number,
    hashes: { sha512: version.files[0].hashes.sha512 },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  readLockFile.mockResolvedValue([]);
  getVersion.mockImplementation(async (versionId) => makeVersion(versionId, `proj-${versionId}`));
  getProjectTitle.mockResolvedValue('Resolved Title');
  primaryFile.mockImplementation((version) => version.files[0]);
  downloadFor.mockImplementation((version) => makeDownload(version));
  installResolvedMod.mockResolvedValue({});
  installRequiredDependencies.mockResolvedValue([]);
});

describe('updateMods', () => {
  it('returns empty updated and failed lists when given no mod ids', async () => {
    const result = await updateMods('p1', []);

    expect(result).toEqual({ updated: [], failed: [] });
    expect(readLockFile).not.toHaveBeenCalled();
  });

  it('skips mod ids that are absent from the lock file or have no updateAvailable', async () => {
    readLockFile.mockResolvedValue([makeMod({ id: 'no-update', name: 'No Update' })]);

    const result = await updateMods('p1', ['missing', 'no-update']);

    expect(result).toEqual({ updated: [], failed: [] });
    expect(getVersion).not.toHaveBeenCalled();
    expect(installResolvedMod).not.toHaveBeenCalled();
  });

  it('installs offered updates in the order asked for', async () => {
    const modA = makeMod({
      id: 'a',
      name: 'Mod A',
      updateAvailable: { versionId: 'v-a', versionNumber: '2.0.0', projectId: 'proj-a' },
    });
    const modB = makeMod({
      id: 'b',
      name: 'Mod B',
      updateAvailable: { versionId: 'v-b', versionNumber: '3.0.0', projectId: 'proj-b' },
    });
    const order: string[] = [];
    readLockFile.mockResolvedValue([modA, modB]);
    installResolvedMod.mockImplementation(async (_profileId, identity) => {
      order.push(identity.name);
      return {};
    });

    const result = await updateMods('p1', ['b', 'a']);

    expect(result).toEqual({ updated: ['Mod B', 'Mod A'], failed: [] });
    expect(order).toEqual(['Mod B', 'Mod A']);
  });

  it('fetches the pinned version by versionId, checks primaryFile, and passes expected arguments to installResolvedMod', async () => {
    const mod = makeMod({
      id: 'old-id',
      name: 'Sodium',
      updateAvailable: { versionId: 'v2', versionNumber: '0.6.5', projectId: 'proj-sodium' },
    });
    const version = makeVersion('v2', 'proj-sodium', '0.6.5');
    const resolvedDownload = makeDownload(version);
    readLockFile.mockResolvedValue([mod]);
    getVersion.mockResolvedValue(version);
    downloadFor.mockReturnValue(resolvedDownload);

    await updateMods('p1', ['old-id']);

    expect(getVersion).toHaveBeenCalledWith('v2');
    expect(primaryFile).toHaveBeenCalledWith(version);
    expect(installResolvedMod).toHaveBeenCalledWith(
      'p1',
      { id: 'proj-sodium', name: 'Sodium', source: 'modrinth' },
      resolvedDownload,
      'old-id',
    );
  });

  it('installs what the new build needs before the build itself', async () => {
    const mod = makeMod({
      id: 'sodium',
      name: 'Sodium',
      updateAvailable: { versionId: 'v2', versionNumber: '0.6.5', projectId: 'proj-sodium' },
    });
    const version = makeVersion('v2', 'proj-sodium', '0.6.5');
    const steps: string[] = [];
    readLockFile.mockResolvedValue([mod]);
    getVersion.mockResolvedValue(version);
    installResolvedMod.mockImplementation(async () => {
      steps.push('install');
      return {};
    });
    installRequiredDependencies.mockImplementation(async () => {
      steps.push('deps');
      return [];
    });

    await updateMods('p1', ['sodium']);

    expect(installRequiredDependencies).toHaveBeenCalledWith('p1', version);
    expect(steps).toEqual(['deps', 'install']);
  });

  it('uses the stored name without calling getProjectTitle for a modrinth mod', async () => {
    readLockFile.mockResolvedValue([
      makeMod({
        id: 'sodium',
        name: 'Sodium',
        source: 'modrinth',
        updateAvailable: { versionId: 'v2', versionNumber: '0.6.5', projectId: 'proj-sodium' },
      }),
    ]);

    const result = await updateMods('p1', ['sodium']);

    expect(getProjectTitle).not.toHaveBeenCalled();
    expect(result).toEqual({ updated: ['Sodium'], failed: [] });
  });

  it('fetches the project title for a non-modrinth mod and reports it as updated', async () => {
    readLockFile.mockResolvedValue([
      makeMod({
        id: 'bundled-1',
        name: 'sodium-mc1.21.4.jar',
        source: 'local',
        updateAvailable: { versionId: 'v2', versionNumber: '0.6.5', projectId: 'proj-sodium' },
      }),
    ]);
    getProjectTitle.mockResolvedValue('Sodium');

    const result = await updateMods('p1', ['bundled-1']);

    expect(getProjectTitle).toHaveBeenCalledWith('proj-sodium');
    expect(installResolvedMod).toHaveBeenCalledWith(
      'p1',
      { id: 'proj-sodium', name: 'Sodium', source: 'modrinth' },
      expect.anything(),
      'bundled-1',
    );
    expect(result).toEqual({ updated: ['Sodium'], failed: [] });
  });

  it('falls back to the stored mod name when fetching the project title fails', async () => {
    readLockFile.mockResolvedValue([
      makeMod({
        id: 'bundled-1',
        name: 'sodium-mc1.21.4.jar',
        source: 'local',
        updateAvailable: { versionId: 'v2', versionNumber: '0.6.5', projectId: 'proj-sodium' },
      }),
    ]);
    getProjectTitle.mockRejectedValue(new Error('API down'));

    const result = await updateMods('p1', ['bundled-1']);

    expect(result).toEqual({ updated: ['sodium-mc1.21.4.jar'], failed: [] });
  });

  it('re-reads the lock file for each mod id', async () => {
    const first = makeMod({
      id: 'first',
      name: 'First',
      updateAvailable: { versionId: 'v1', versionNumber: '2.0.0', projectId: 'proj-1' },
    });
    const secondInitial = makeMod({
      id: 'second',
      name: 'Second',
      updateAvailable: { versionId: 'v2-old', versionNumber: '2.0.0', projectId: 'proj-2' },
    });
    const secondUpdated = makeMod({
      id: 'second',
      name: 'Second',
      updateAvailable: { versionId: 'v2-new', versionNumber: '2.1.0', projectId: 'proj-2' },
    });
    readLockFile
      .mockResolvedValueOnce([first, secondInitial])
      .mockResolvedValueOnce([secondUpdated]);

    await updateMods('p1', ['first', 'second']);

    expect(readLockFile).toHaveBeenCalledTimes(2);
    expect(getVersion).toHaveBeenNthCalledWith(1, 'v1');
    expect(getVersion).toHaveBeenNthCalledWith(2, 'v2-new');
  });

  it('records an Error failure message and continues updating the remaining mods', async () => {
    readLockFile.mockResolvedValue([
      makeMod({
        id: 'broken',
        name: 'Broken Mod',
        updateAvailable: { versionId: 'v-bad', versionNumber: '2.0.0', projectId: 'proj-bad' },
      }),
      makeMod({
        id: 'good',
        name: 'Good Mod',
        updateAvailable: { versionId: 'v-good', versionNumber: '3.0.0', projectId: 'proj-good' },
      }),
    ]);
    getVersion.mockImplementation(async (versionId) => {
      if (versionId === 'v-bad') throw new Error('File removed');
      return makeVersion(versionId, 'proj-good', '3.0.0');
    });

    const result = await updateMods('p1', ['broken', 'good']);

    expect(result).toEqual({
      updated: ['Good Mod'],
      failed: [{ name: 'Broken Mod', error: 'File removed' }],
    });
    expect(logWarn).toHaveBeenCalledWith('Failed to update Broken Mod in profile p1: File removed');
  });

  it('records a stringified non-Error failure and continues updating the remaining mods', async () => {
    readLockFile.mockResolvedValue([
      makeMod({
        id: 'broken',
        name: 'Broken Mod',
        updateAvailable: { versionId: 'v-bad', versionNumber: '2.0.0', projectId: 'proj-bad' },
      }),
      makeMod({
        id: 'good',
        name: 'Good Mod',
        updateAvailable: { versionId: 'v-good', versionNumber: '3.0.0', projectId: 'proj-good' },
      }),
    ]);
    getVersion.mockImplementation(async (versionId) => {
      if (versionId === 'v-bad') throw 'network reset';
      return makeVersion(versionId, 'proj-good', '3.0.0');
    });

    const result = await updateMods('p1', ['broken', 'good']);

    expect(result).toEqual({
      updated: ['Good Mod'],
      failed: [{ name: 'Broken Mod', error: 'network reset' }],
    });
  });

  it('does not call installResolvedMod when primaryFile throws and records the failure', async () => {
    readLockFile.mockResolvedValue([
      makeMod({
        id: 'empty',
        name: 'Empty Mod',
        updateAvailable: { versionId: 'v-empty', versionNumber: '2.0.0', projectId: 'proj-empty' },
      }),
    ]);
    primaryFile.mockImplementation(() => {
      throw new Error('No files found for version v-empty');
    });

    const result = await updateMods('p1', ['empty']);

    expect(installResolvedMod).not.toHaveBeenCalled();
    expect(installRequiredDependencies).not.toHaveBeenCalled();
    expect(result).toEqual({
      updated: [],
      failed: [{ name: 'Empty Mod', error: 'No files found for version v-empty' }],
    });
  });

  it('logs info with the resolved name, version number, and profile id on success', async () => {
    readLockFile.mockResolvedValue([
      makeMod({
        id: 'sodium',
        name: 'Sodium',
        updateAvailable: { versionId: 'v2', versionNumber: '0.6.5', projectId: 'proj-sodium' },
      }),
    ]);

    await updateMods('p1', ['sodium']);

    expect(logInfo).toHaveBeenCalledWith('Updated Sodium to 0.6.5 in profile p1');
  });
});
