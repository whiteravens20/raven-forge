// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withDistinctEntries } from '../src/core/mods/manifest-entries';
import type { ModManifest, ResourcePackEntry } from '../src/shared/manifest-schema';

let root: string;
let server: http.Server;
let base: string;
let served: Record<string, string>;

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

type Content = typeof import('../src/core/mods/content-manager');

let content: Content;
const PROFILE = 'p1';

const sha256 = (body: string) => crypto.createHash('sha256').update(body).digest('hex');
const packsDir = () => path.join(root, 'data', 'profiles', PROFILE, '.minecraft', 'resourcepacks');

function manifestPack(id: string, fileName: string, body: string): ResourcePackEntry {
  served[`/${fileName}`] = body;
  return {
    id,
    name: id,
    source: 'url',
    url: `${base}/${fileName}`,
    fileName,
    sha256: sha256(body),
  } as ResourcePackEntry;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-content-const-'));
  process.env.RAVENFORGE_DATA_DIR = path.join(root, 'data');

  served = {};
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
  delete process.env.RAVENFORGE_DATA_DIR;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true });
});

describe('a list from before each file of a pack had an id of its own', () => {
  it('has every resource pack once after a sync, and after the next', async () => {
    const packs = [
      manifestPack('project', 'first.zip', 'one'),
      manifestPack('project', 'second.zip', 'two'),
    ];
    await fs.mkdir(packsDir(), { recursive: true });
    await fs.writeFile(path.join(packsDir(), 'first.zip'), 'one');
    await fs.writeFile(path.join(packsDir(), 'second.zip'), 'two');
    // As the build before wrote it: a line for each file, both under the id of the project.
    const lines = ['first.zip', 'second.zip'].map((fileName) => ({
      id: 'project',
      name: 'project',
      version: '1',
      source: 'url',
      fileName,
      enabled: true,
      fromManifest: true,
    }));
    const list = path.join(root, 'data', 'profiles', PROFILE, 'resourcepacks.lock');
    await fs.writeFile(list, JSON.stringify(lines));
    const pack = { mods: [], resourcePacks: packs, shaders: [], configFiles: [] };
    const { resourcePacks } = withDistinctEntries(pack as unknown as ModManifest);

    for (let sync = 0; sync < 2; sync++) {
      await content.syncContentFromManifest('resourcepacks', PROFILE, resourcePacks, '1.21.4');
      const now = await content.listContent('resourcepacks', PROFILE);
      expect(now.map((one) => one.fileName)).toEqual(['first.zip', 'second.zip']);
    }
  });
});
