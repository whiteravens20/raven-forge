// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect } from 'vitest';
import { isManifestUrl } from '../src/shared/profile-draft';
import { isSecureContentUrl } from '../src/shared/content-url';

/**
 * The form and the sync, asked about the same address.
 *
 * What the form takes is saved into the profile, and what the sync then refuses
 * is a pack that never arrives. A manifest is fetched over https, or from the
 * player's own computer.
 */
describe('an address of a manifest over plain http', () => {
  it.each(['http://packs.example.net/manifest.json', 'http://192.168.1.10/manifest.json'])(
    'refuses plain http to another computer, as a sync does: %s',
    (url) => {
      expect(isSecureContentUrl(url)).toBe(false);
      expect(isManifestUrl(url)).toBe(false);
    },
  );

  it.each(['http://localhost:8080/manifest.json', 'http://[::1]:8080/manifest.json'])(
    'takes plain http to the player’s own computer, as a sync does: %s',
    (url) => {
      expect(isSecureContentUrl(url)).toBe(true);
      expect(isManifestUrl(url)).toBe(true);
    },
  );
});
