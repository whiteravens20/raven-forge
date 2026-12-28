// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getShaderLoaderState } from '../src/core/mods/shader-loader';
import { getInstalledMods } from '../src/core/mods/mod-sync';
import {
  getModVersions,
  getProjectTitle,
  type ModrinthVersion,
} from '../src/core/mods/modrinth-api';
import { requiredDependencies } from '../src/core/mods/compatibility';
import type { InstalledMod } from '../src/shared/ipc-types';

vi.mock('../src/main/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../src/core/mods/mod-sync', () => ({
  getInstalledMods: vi.fn(),
  installModrinthVersion: vi.fn(),
  installRequiredDependencies: vi.fn(),
}));

vi.mock('../src/core/mods/modrinth-api', () => ({
  getModVersions: vi.fn(),
  getProjectTitle: vi.fn(),
}));

vi.mock('../src/core/mods/compatibility', () => ({
  requiredDependencies: vi.fn(),
}));

const IRIS_ID = 'YL57xq9U';
const OCULUS_ID = 'GchcoXML';

function makeMod(overrides: Partial<InstalledMod> & Pick<InstalledMod, 'id'>): InstalledMod {
  return {
    name: overrides.id,
    version: '1.0.0',
    source: 'modrinth',
    fileName: `${overrides.id}.jar`,
    enabled: true,
    fromManifest: false,
    ...overrides,
  };
}

function makeVersion(id: string, versionNumber: string): ModrinthVersion {
  return {
    id,
    version_number: versionNumber,
  } as ModrinthVersion;
}

describe('getShaderLoaderState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getInstalledMods).mockResolvedValue([]);
    vi.mocked(getModVersions).mockResolvedValue([]);
    vi.mocked(requiredDependencies).mockReturnValue([]);
    vi.mocked(getProjectTitle).mockImplementation(async (projectId) => projectId);
  });

  it('returns unsupported for vanilla without checking installed mods or Modrinth', async () => {
    const state = await getShaderLoaderState('profile-1', '1.21.1', 'vanilla');

    expect(state).toEqual({ status: 'unsupported' });
    expect(getInstalledMods).not.toHaveBeenCalled();
    expect(getModVersions).not.toHaveBeenCalled();
  });

  it('returns already-installed when a candidate is present by id', async () => {
    vi.mocked(getInstalledMods).mockResolvedValue([makeMod({ id: IRIS_ID })]);

    const state = await getShaderLoaderState('profile-1', '1.21.1', 'fabric');

    expect(state).toEqual({ status: 'already-installed' });
    expect(getInstalledMods).toHaveBeenCalledWith('profile-1');
    expect(getModVersions).not.toHaveBeenCalled();
  });

  it('returns already-installed when a candidate is present by projectId', async () => {
    vi.mocked(getInstalledMods).mockResolvedValue([
      makeMod({ id: 'pack-entry-iris', projectId: IRIS_ID, fromManifest: true }),
    ]);

    const state = await getShaderLoaderState('profile-1', '1.21.1', 'fabric');

    expect(state).toEqual({ status: 'already-installed' });
    expect(getModVersions).not.toHaveBeenCalled();
  });

  it('returns no-build with mcVersion and modLoader when no candidate has a build', async () => {
    vi.mocked(getModVersions).mockResolvedValue([]);

    const state = await getShaderLoaderState('profile-1', '1.16.5', 'fabric');

    expect(state).toEqual({ status: 'no-build', mcVersion: '1.16.5', modLoader: 'fabric' });
    expect(getModVersions).toHaveBeenCalledWith(IRIS_ID, '1.16.5', ['fabric']);
  });

  it('returns choose with the newest build and resolved dependencies', async () => {
    const installed = [makeMod({ id: 'some-other-mod' })];
    const newest = makeVersion('ver-newest', '1.8.0+1.21.1');
    const older = makeVersion('ver-older', '1.7.0+1.21.1');

    vi.mocked(getInstalledMods).mockResolvedValue(installed);
    vi.mocked(getModVersions).mockResolvedValue([newest, older]);
    vi.mocked(requiredDependencies).mockReturnValue([{ projectId: 'AANobbMI', versionId: null }]);
    vi.mocked(getProjectTitle).mockResolvedValue('Sodium');

    const state = await getShaderLoaderState('profile-42', '1.21.1', 'fabric');

    expect(getInstalledMods).toHaveBeenCalledWith('profile-42');
    expect(getModVersions).toHaveBeenCalledWith(IRIS_ID, '1.21.1', ['fabric']);
    expect(requiredDependencies).toHaveBeenCalledWith(newest, installed);
    expect(getProjectTitle).toHaveBeenCalledWith('AANobbMI');
    expect(state).toEqual({
      status: 'choose',
      options: [
        {
          id: IRIS_ID,
          name: 'Iris Shaders',
          version: '1.8.0+1.21.1',
          dependencies: ['Sodium'],
          recommended: true,
        },
      ],
    });
  });

  it('falls back to version id when version_number is empty', async () => {
    vi.mocked(getModVersions).mockResolvedValue([makeVersion('fallback-id-99', '')]);

    const state = await getShaderLoaderState('profile-1', '1.21.1', 'fabric');

    expect(state).toEqual({
      status: 'choose',
      options: [
        {
          id: IRIS_ID,
          name: 'Iris Shaders',
          version: 'fallback-id-99',
          dependencies: [],
          recommended: true,
        },
      ],
    });
  });

  it('passes quilt and fabric loaders to Modrinth for a Quilt profile', async () => {
    vi.mocked(getModVersions).mockResolvedValue([makeVersion('iris-q', '1.8.0')]);

    const state = await getShaderLoaderState('profile-1', '1.21.1', 'quilt');

    expect(getModVersions).toHaveBeenCalledWith(IRIS_ID, '1.21.1', ['quilt', 'fabric']);
    expect(state).toEqual({
      status: 'choose',
      options: [
        {
          id: IRIS_ID,
          name: 'Iris Shaders',
          version: '1.8.0',
          dependencies: [],
          recommended: true,
        },
      ],
    });
  });

  it('offers Oculus as recommended on NeoForge when Iris has no build', async () => {
    vi.mocked(getModVersions).mockImplementation(async (projectId) => {
      if (projectId === IRIS_ID) return [];
      if (projectId === OCULUS_ID) return [makeVersion('oculus-1', '1.7.0')];
      return [];
    });

    const state = await getShaderLoaderState('profile-1', '1.20.1', 'neoforge');

    expect(getModVersions).toHaveBeenNthCalledWith(1, IRIS_ID, '1.20.1', ['neoforge']);
    expect(getModVersions).toHaveBeenNthCalledWith(2, OCULUS_ID, '1.20.1', ['neoforge']);
    expect(state).toEqual({
      status: 'choose',
      options: [
        {
          id: OCULUS_ID,
          name: 'Oculus',
          version: '1.7.0',
          dependencies: [],
          recommended: true,
        },
      ],
    });
  });

  it('offers both Iris and Oculus on NeoForge with only Iris recommended', async () => {
    vi.mocked(getModVersions).mockImplementation(async (projectId) => {
      if (projectId === IRIS_ID) return [makeVersion('iris-nf', '1.8.0')];
      if (projectId === OCULUS_ID) return [makeVersion('oculus-nf', '1.7.0')];
      return [];
    });

    const state = await getShaderLoaderState('profile-1', '1.21.1', 'neoforge');

    expect(state).toEqual({
      status: 'choose',
      options: [
        {
          id: IRIS_ID,
          name: 'Iris Shaders',
          version: '1.8.0',
          dependencies: [],
          recommended: true,
        },
        {
          id: OCULUS_ID,
          name: 'Oculus',
          version: '1.7.0',
          dependencies: [],
          recommended: false,
        },
      ],
    });
  });

  it('offers only Oculus on Forge', async () => {
    vi.mocked(getModVersions).mockResolvedValue([makeVersion('oculus-f', '1.6.15')]);

    const state = await getShaderLoaderState('profile-1', '1.20.1', 'forge');

    expect(getModVersions).toHaveBeenCalledTimes(1);
    expect(getModVersions).toHaveBeenCalledWith(OCULUS_ID, '1.20.1', ['forge']);
    expect(state).toEqual({
      status: 'choose',
      options: [
        {
          id: OCULUS_ID,
          name: 'Oculus',
          version: '1.6.15',
          dependencies: [],
          recommended: true,
        },
      ],
    });
  });
});
