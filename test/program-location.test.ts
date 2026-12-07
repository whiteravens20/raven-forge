// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: {} }));

const { installerFolderFor } = await import('../src/core/config/program-location');

/**
 * Which folder an installer owns, and so which one the data must stay out of.
 */
describe('the folder Windows’ installer keeps the program in', () => {
  const exe = path.join('games', 'raven-forge-launcher', 'Raven Forge Launcher.exe');

  it('is the folder the packaged program runs from on Windows', () => {
    expect(installerFolderFor(true, 'win32', exe)).toBe(path.join('games', 'raven-forge-launcher'));
  });

  it('is none for a launcher run from source', () => {
    expect(installerFolderFor(false, 'win32', exe)).toBeNull();
  });

  it('is none on Linux, where no installer empties the folder at an update', () => {
    expect(installerFolderFor(true, 'linux', exe)).toBeNull();
  });
});
