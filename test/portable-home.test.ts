// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { fileBrowserDataAway, resolveAppHome } from '../src/core/config/app-home';

/**
 * A portable install: `RAVENFORGE_DATA_DIR` names a folder on a stick, and the
 * folder is as often as not the one the program lies in.
 */

let root: string;
const stick = () => path.join(root, 'stick');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-portable-'));
  fs.mkdirSync(stick());
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the first start in a folder chosen for a portable install', () => {
  it('leaves what else is in a folder that was chosen for a portable install', () => {
    fs.writeFileSync(path.join(stick(), 'Raven-Forge.AppImage'), 'the program');
    fs.writeFileSync(
      path.join(stick(), 'start.sh'),
      'RAVENFORGE_DATA_DIR="$PWD" ./Raven-Forge.AppImage',
    );
    fs.mkdirSync(path.join(stick(), 'Photos'));
    fs.writeFileSync(path.join(stick(), 'Photos', 'holiday.jpg'), 'a picture');

    // What `establishAppHome` does with the variable set, in its order.
    const home = resolveAppHome(path.join(root, 'appData'), stick(), process.platform);
    fileBrowserDataAway(home);

    expect(home.dir).toBe(stick());
    expect(fs.readdirSync(stick()).sort()).toEqual([
      'Photos',
      'Raven-Forge.AppImage',
      'browser',
      'start.sh',
    ]);
    expect(fs.readdirSync(path.join(stick(), 'browser'))).toEqual([]);
  });
});
