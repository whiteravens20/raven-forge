// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * A Java runtime swapped in on Windows, with an antivirus reading it.
 *
 * Windows gives a folder no other name while a file in it is open, and the
 * files in this one were written a moment ago. The antivirus lets go of them
 * soon. The runtime has to be there still when it does.
 *
 * Windows is played here: its name for the system, its `java.exe`, and its
 * answer to the rename. Its own `tar` is this system's.
 */

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/core/util/system-tool', () => ({ systemTool: (name: string) => name }));

const platform = process.platform;
let root: string;
let server: http.Server;

/** An archive with everything under one folder at its top, as Adoptium ships one. */
async function runtimeArchive(): Promise<Buffer> {
  const bin = path.join(root, 'stage', 'jdk-21.0.3+9-jre', 'bin');
  await fs.mkdir(bin, { recursive: true });
  const says = `#!/bin/sh\necho 'openjdk version "21.0.3" 2024-04-16' >&2\n`;
  await fs.writeFile(path.join(bin, 'java.exe'), says, { mode: 0o755 });
  const archive = path.join(root, 'archive');
  const stage = path.join(root, 'stage');
  await promisify(execFile)('tar', ['-czf', archive, '-C', stage, 'jdk-21.0.3+9-jre']);
  return fs.readFile(archive);
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-held-runtime-'));
  process.env.RAVENFORGE_DATA_DIR = path.join(root, 'data');
  const archive = await runtimeArchive();
  server = http.createServer((_req, res) => res.end(archive));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const link = `http://127.0.0.1:${(server.address() as AddressInfo).port}/jre.zip`;
  const checksum = crypto.createHash('sha256').update(archive).digest('hex');
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) =>
    input === link
      ? realFetch(input, init)
      : new Response(JSON.stringify([{ binary: { package: { link, checksum } } }])),
  );
  Object.defineProperty(process, 'platform', { value: 'win32' });
});

afterEach(async () => {
  Object.defineProperty(process, 'platform', { value: platform });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete process.env.RAVENFORGE_DATA_DIR;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true });
});

describe.skipIf(platform === 'win32')('a runtime that an antivirus is reading', () => {
  it('installs the runtime although Windows refuses its folder a name at first', async () => {
    const { ensureJavaVersion } = await import('../src/core/java/java-manager');
    const rename = fs.rename.bind(fs);
    let reading = true;
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (reading && (await fs.stat(from)).isDirectory()) {
        reading = false;
        const message = `EPERM: operation not permitted, rename '${String(from)}'`;
        throw Object.assign(new Error(message), { code: 'EPERM' });
      }
      return rename(from, to);
    });

    await expect(ensureJavaVersion(21)).resolves.toMatchObject({ version: 21 });

    expect(reading).toBe(false);
    expect(await fs.readdir(path.join(root, 'data', 'java'))).toEqual(['jre-21']);
  });
});
