// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

/**
 * The servers the launcher talks to, and the documents that say which they are.
 *
 * `docs/PRIVACY.md` calls a difference between it and the launcher a bug, and
 * somebody setting up a firewall takes it at its word. The first list is every
 * address in the constants the downloads are made with, so a new one that nobody
 * wrote down fails here. The second is where the services lead on to: they answer
 * with the address of the file, and that is another server.
 */

const read = (file: string) => fs.readFile(path.resolve(import.meta.dirname, '..', file), 'utf-8');

/** Looked up at each of the services on 2026-12-28. */
const LED_TO = [
  'piston-data.mojang.com',
  'textures.minecraft.net',
  'maven.fabricmc.net',
  'maven.quiltmc.org',
  'github.com',
  'release-assets.githubusercontent.com',
];

describe('the servers the launcher talks to', () => {
  it('are all in the policy, in both languages', async () => {
    const constants = await read('src/shared/constants.ts');
    // A project's page is opened in the browser, and is not one the launcher asks.
    const asked = [...constants.matchAll(/https:\/\/([a-z0-9.-]+)/g)]
      .map((match) => match[1])
      .filter((host) => host !== 'modrinth.com');
    expect(asked.length).toBeGreaterThan(10);

    for (const file of ['docs/PRIVACY.md', 'docs/PRIVACY.pl.md']) {
      const policy = await read(file);
      const missing = [...new Set([...asked, ...LED_TO])].filter((host) => !policy.includes(host));
      expect(missing, file).toEqual([]);
    }
  });

  it('are on the page as well, those the services lead on to by name', async () => {
    const page = await read('src/renderer/pages/PrivacyPage.tsx');
    expect(LED_TO.filter((host) => !page.includes(`'${host}'`))).toEqual([]);
  });
});
