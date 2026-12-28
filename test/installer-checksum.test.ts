// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * A Maven repository that is having a bad day: the installer is there, and what
 * answers for the checksums beside it is an error page.
 */

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/main/window', () => ({ getMainWindow: () => undefined }));
vi.mock('electron', () => ({ app: { getPreferredSystemLanguages: () => ['en-US'] } }));

let base = '';
vi.mock('../src/shared/constants', async (original) => ({
  ...(await original<typeof import('../src/shared/constants')>()),
  get FORGE_MAVEN_ROOT() {
    return `${base}/forge`;
  },
}));

const MC = '1.20.1';
const BUILD = '47.4.10';
const INSTALLER = `/forge/${MC}-${BUILD}/forge-${MC}-${BUILD}-installer.jar`;
const clientBytes = Buffer.from('the vanilla client');
const sha1 = (data: Buffer) => crypto.createHash('sha1').update(data).digest('hex');

vi.mock('../src/core/minecraft/version-manifest', () => ({
  getVersionMeta: async () => ({
    id: MC,
    javaVersion: { majorVersion: 17 },
    downloads: {
      client: { url: `${base}/client.jar`, sha1: sha1(clientBytes), size: clientBytes.length },
    },
  }),
}));

let root: string;
let server: http.Server;
let installerBytes: Buffer;
let mod: typeof import('../src/core/modloader/forge-installer');

/** Answers `-version` as Java 17, and writes down every other time it is started. */
async function writeFakeJava(): Promise<string> {
  const bin = path.join(root, 'jdk', 'bin', 'java');
  await fs.mkdir(path.dirname(bin), { recursive: true });
  await fs.writeFile(
    bin,
    `#!/bin/sh\n` +
      `if [ "$1" = "-version" ]; then echo 'openjdk version "17.0.9" 2023-10-17' >&2; exit 0; fi\n` +
      `echo "$PWD" >> "${root}/installer-runs"\n`,
    { mode: 0o755 },
  );
  return bin;
}

const installerRan = () =>
  fs.access(path.join(root, 'installer-runs')).then(
    () => true,
    () => false,
  );

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-maven-errors-'));
  process.env.RAVENFORGE_DATA_DIR = root;

  // A jar with the one entry the launcher reads before it runs the installer.
  const { ZipWriter } = await import('../src/core/packs/zip-writer');
  const file = path.join(root, 'build-installer.jar');
  const zip = await ZipWriter.create(file);
  await zip.addBuffer('version.json', Buffer.from(JSON.stringify({ id: `${MC}-forge-${BUILD}` })));
  await zip.finish();
  installerBytes = await fs.readFile(file);
  await fs.rm(file);

  server = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (/\.sha(1|256|512)$/.test(url)) {
      res.statusCode = 503;
      res.end('Service Unavailable');
    } else if (url === INSTALLER) res.end(installerBytes);
    else if (url === '/client.jar') res.end(clientBytes);
    else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  mod = await import('../src/core/modloader/forge-installer');
});

afterEach(async () => {
  delete process.env.RAVENFORGE_DATA_DIR;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true });
});

const install = (javaPath: string) =>
  mod.installForgeLike('forge', BUILD, MC, () => {}, { javaPath });

describe.skipIf(process.platform === 'win32')('a repository that answers with an error', () => {
  it('is not reported as one that publishes no checksum', async () => {
    const refusal = await install(await writeFakeJava()).then(
      () => 'installed',
      (err: Error) => err.message,
    );

    expect(refusal).not.toMatch(/publishes no checksum|allow unverified/);
    expect(refusal).toMatch(/503/);
    expect(await installerRan()).toBe(false);
  });

  it('does not have its installer run unverified, even where that is allowed', async () => {
    const { updateSettings } = await import('../src/core/config/settings-manager');
    await updateSettings({ allowUnverifiedLoaderInstaller: true });

    await install(await writeFakeJava()).catch(() => undefined);

    expect(await installerRan()).toBe(false);
  });
});
