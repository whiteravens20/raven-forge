// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ResourcePackEntry } from '../src/shared/manifest-schema';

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

describe('syncContentFromManifest', () => {
  it('keeps a dropped entry’s file when another manifest entry uses the same file name', async () => {
    await content.syncContentFromManifest(
      'resourcepacks',
      PROFILE,
      [manifestPack('old-pack', 'shared.zip', 'pack-v1')],
      '1.21.1',
    );

    await content.syncContentFromManifest(
      'resourcepacks',
      PROFILE,
      [manifestPack('new-pack', 'shared.zip', 'pack-v2')],
      '1.21.1',
    );

    const installed = await content.listContent('resourcepacks', PROFILE);
    expect(installed.map((item) => ({ id: item.id, fileName: item.fileName }))).toEqual([
      { id: 'new-pack', fileName: 'shared.zip' },
    ]);
    expect(await fs.readFile(path.join(packsDir(), 'shared.zip'), 'utf-8')).toBe('pack-v2');
  });

  it('removes a dropped entry’s file when no kept entry uses it', async () => {
    await content.syncContentFromManifest(
      'resourcepacks',
      PROFILE,
      [manifestPack('old-pack', 'old.zip', 'pack-v1')],
      '1.21.1',
    );

    await content.syncContentFromManifest('resourcepacks', PROFILE, [], '1.21.1');

    expect(await content.listContent('resourcepacks', PROFILE)).toEqual([]);
    await expect(fs.stat(path.join(packsDir(), 'old.zip'))).rejects.toThrow();
  });
});
