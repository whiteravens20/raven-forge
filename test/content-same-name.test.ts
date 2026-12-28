// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';

let root: string;
let server: http.Server;
let base: string;
let served: Record<string, string>;
let projects: Record<string, { title: string; versions: ModrinthVersion[] }>;
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

vi.mock('../src/core/mods/modrinth-api', async (original) => ({
  ...(await original<typeof import('../src/core/mods/modrinth-api')>()),
  getModVersions: async (projectId: string) => projects[projectId]?.versions ?? [],
  getVersion: async (versionId: string) => {
    const all = Object.values(projects).flatMap((project) => project.versions);
    const found = all.find((version) => version.id === versionId);
    if (!found) throw new Error(`No version ${versionId}`);
    return found;
  },
  getProjectTitle: async (projectId: string) => projects[projectId].title,
}));

type Content = typeof import('../src/core/mods/content-manager');

let content: Content;
const PROFILE = 'p1';

const hash = (algorithm: string, body: string) =>
  crypto.createHash(algorithm).update(body).digest('hex');
const packsDir = () => path.join(root, 'data', 'profiles', PROFILE, '.minecraft', 'resourcepacks');

function makeVersion(
  projectId: string,
  versionId: string,
  versionNumber: string,
  fileName: string,
  body: string,
): ModrinthVersion {
  served[`/${fileName}`] = body;
  return {
    id: versionId,
    project_id: projectId,
    version_number: versionNumber,
    files: [
      {
        url: `${base}/${fileName}`,
        filename: fileName,
        primary: true,
        hashes: { sha1: hash('sha1', body), sha512: hash('sha512', body) },
      },
    ],
  } as ModrinthVersion;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-content-case-'));
  process.env.RAVENFORGE_DATA_DIR = path.join(root, 'data');

  served = {};
  projects = {};
  server = http.createServer((req, res) => {
    const body = served[req.url ?? ''];
    if (body === undefined) {
      res.statusCode = 404;
      res.end('missing');
      return;
    }
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address === 'string' || !address) throw new Error('no port');
  base = `http://127.0.0.1:${address.port}`;

  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  content = await import('../src/core/mods/content-manager');
});

afterEach(async () => {
  if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
  delete process.env.RAVENFORGE_DATA_DIR;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true });
});

describe('installContent', () => {
  it('does not remove the file on Windows when an update only changes its letter case', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    const projectId = 'pack';
    projects[projectId] = {
      title: 'Pack',
      versions: [
        makeVersion(projectId, 'v1', '1.0.0', 'Pack.zip', 'old-bytes'),
        makeVersion(projectId, 'v2', '2.0.0', 'pack.zip', 'new-bytes'),
      ],
    };

    await content.installContent('resourcepacks', PROFILE, projectId, 'v1');
    const updated = await content.installContent('resourcepacks', PROFILE, projectId, 'v2');

    expect(updated.fileName).toBe('pack.zip');
    await expect(fs.access(path.join(packsDir(), 'Pack.zip'))).resolves.toBeUndefined();
    expect(await fs.readFile(path.join(packsDir(), 'pack.zip'), 'utf-8')).toBe('new-bytes');
  });

  it('still removes the old file on Windows when an update changes to a different name', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    const projectId = 'pack';
    projects[projectId] = {
      title: 'Pack',
      versions: [
        makeVersion(projectId, 'v1', '1.0.0', 'Pack.zip', 'old-bytes'),
        makeVersion(projectId, 'v2', '2.0.0', 'Other.zip', 'new-bytes'),
      ],
    };

    await content.installContent('resourcepacks', PROFILE, projectId, 'v1');
    await content.installContent('resourcepacks', PROFILE, projectId, 'v2');

    await expect(fs.access(path.join(packsDir(), 'Pack.zip'))).rejects.toThrow();
    expect(await fs.readFile(path.join(packsDir(), 'Other.zip'), 'utf-8')).toBe('new-bytes');
  });
});
