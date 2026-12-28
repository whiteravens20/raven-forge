// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { downloadToFile } from '../src/core/net/download';

/**
 * A download onto a disk that fills up.
 *
 * A write that does not fit is no error at first. The disk takes what it has
 * room for and says how much that was, and only the next write is refused. The
 * last piece of a file has no next write.
 */

let dir: string;
let server: http.Server;
let address: string;
const body = 'x'.repeat(1000);

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-full-disk-'));
  server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-length': String(body.length) });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const at = server.address();
  if (typeof at === 'string' || !at) throw new Error('no port');
  address = `http://127.0.0.1:${at.port}/mod.jar`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(dir, { recursive: true, force: true });
});

/** Leave the disk room for so many bytes more, whichever way they are written. */
async function leaveRoomFor(bytes: number): Promise<void> {
  const probe = await fs.open(path.join(dir, 'probe'), 'w');
  const handles = Object.getPrototypeOf(probe) as {
    write: (from: Uint8Array, offset?: number, length?: number) => Promise<unknown>;
    writeFile: (from: Uint8Array) => Promise<void>;
  };
  await probe.close();
  await fs.rm(path.join(dir, 'probe'));

  let room = bytes;
  const write = handles.write;
  vi.spyOn(handles, 'write').mockImplementation(function (
    this: unknown,
    from,
    offset = 0,
    length = from.length - offset,
  ) {
    if (length > 0 && room === 0) {
      const message = 'ENOSPC: no space left on device, write';
      return Promise.reject(Object.assign(new Error(message), { code: 'ENOSPC' }));
    }
    const fits = Math.min(length, room);
    room -= fits;
    return write.call(this, from, offset, fits);
  });
  vi.spyOn(handles, 'writeFile').mockImplementation(async function (
    this: { write: typeof write },
    from,
  ) {
    let written = 0;
    while (written < from.length) {
      const answer = (await this.write(from, written)) as { bytesWritten: number };
      written += answer.bytesWritten;
    }
  });
}

describe('a download the disk has no room for', () => {
  it('is refused when the disk fills up, and leaves what was there', async () => {
    const dest = path.join(dir, 'mod.jar');
    await fs.writeFile(dest, 'the build already installed');
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    await leaveRoomFor(400);

    await expect(
      downloadToFile(address, dest, { verify: { hashes: { sha256 }, label: 'mod.jar' } }),
    ).rejects.toThrow(/ENOSPC/);

    expect(await fs.readFile(dest, 'utf-8')).toBe('the build already installed');
    expect(await fs.readdir(dir)).toEqual(['mod.jar']);
  });
});
