// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';

let userData: string;
let held = false;

vi.mock('electron', () => ({ app: { getPath: () => userData } }));
vi.mock('../src/core/config/program-location', () => ({ installerFolder: () => null }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const refuse = () => {
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
  };
  const patched = {
    ...actual,
    renameSync: (from: string, to: string) => (held ? refuse() : actual.renameSync(from, to)),
    rmSync: (target: string, options?: object) =>
      held ? refuse() : actual.rmSync(target, options),
  };
  return { ...patched, default: patched };
});

const { dataRoot, reloadDataRoot } = await import('../src/core/config/data-root');

afterEach(async () => {
  held = false;
  await realFs.rm(path.dirname(userData), { recursive: true, force: true });
});

describe('a pointer that an older build wrote', () => {
  it('is followed though an antivirus has the new form of it open', async () => {
    const tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-pointer-held-'));
    userData = path.join(tmp, 'userData');
    const data = path.join(tmp, 'games');
    await realFs.mkdir(userData);
    await realFs.mkdir(path.join(data, 'profiles'), { recursive: true });
    await realFs.writeFile(path.join(userData, 'data-root.txt'), data);

    held = true;
    reloadDataRoot();

    expect(dataRoot()).toBe(data);
  });
});
