// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The file that says where the data is, when it cannot be written.
 *
 * It is the one record of that. Left empty it reads as "nowhere in particular",
 * and the launcher comes up in its home folder with no profiles, which looks
 * like having lost everything.
 */

let userData: string;
let diskFull = false;

vi.mock('electron', () => ({ app: { getPath: () => userData } }));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/config/program-location', () => ({ installerFolder: () => null }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  // A full disk as the system has it: the file is opened, emptied by that, and
  // then takes nothing.
  const writeFile = async (...args: Parameters<typeof actual.writeFile>) => {
    if (!diskFull) return actual.writeFile(...args);
    await actual.writeFile(args[0], '');
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
  const patched = { ...actual, writeFile };
  return { ...patched, default: patched };
});

const { dataRoot, reloadDataRoot, writeDataRootPointer } =
  await import('../src/core/config/data-root');

let tmp: string;

/** A folder the launcher has kept its data in. */
async function used(name: string): Promise<string> {
  const dir = path.join(tmp, name);
  await realFs.mkdir(path.join(dir, 'profiles'), { recursive: true });
  return dir;
}

/** Where the next start of the launcher finds its data. */
function atTheNextStart(): string {
  reloadDataRoot();
  return dataRoot();
}

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-pointer-'));
  userData = path.join(tmp, 'userData');
  await realFs.mkdir(userData);
  diskFull = false;
  reloadDataRoot();
});

afterEach(async () => {
  diskFull = false;
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

describe('the pointer to the data', () => {
  it('names one of the two folders when the disk is full as it is written', async () => {
    const first = await used('first');
    const second = await used('second');
    await writeDataRootPointer(first);

    diskFull = true;
    const written = await writeDataRootPointer(second).then(
      () => true,
      () => false,
    );
    diskFull = false;

    expect(atTheNextStart()).toBe(written ? second : first);
  });

  it('names the new folder when nothing is in the way', async () => {
    await writeDataRootPointer(await used('first'));
    const second = await used('second');

    await writeDataRootPointer(second);

    expect(atTheNextStart()).toBe(second);
  });
});
