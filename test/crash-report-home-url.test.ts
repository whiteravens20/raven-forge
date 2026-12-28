// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect } from 'vitest';
import { redactSecrets } from '../src/core/diagnostics/crash-report';

/**
 * The home folder in a URL, as Java writes one.
 *
 * A loader says where its jars lie at every start, and says it in URLs. There
 * is no blank in a URL, so the account "Jan Kowalski" is `Jan%20Kowalski`
 * there. A letter outside ASCII depends on who was asked: `File.toURI()` leaves
 * it as it is and `Path.toUri()` writes its bytes.
 */
describe('the home folder in a URL that Java wrote', () => {
  it('goes when the account has a blank in its name', () => {
    const out = redactSecrets(
      'Mixin Source=file:/C:/Users/Jan%20Kowalski/AppData/Roaming/raven-forge-launcher/cache/a.jar',
      [],
      'C:\\Users\\Jan Kowalski',
    );

    expect(out).not.toContain('Kowalski');
    // Where the jar lies is still to be read.
    expect(out).toContain('/AppData/Roaming/raven-forge-launcher/cache/a.jar');
  });

  it.each([
    ['as it is', 'file:/home/Paweł%20Nowak/.config/raven-forge-launcher/cache/a.jar'],
    ['as its bytes', 'file:///home/Pawe%C5%82%20Nowak/.config/raven-forge-launcher/cache/a.jar'],
  ])('goes when a letter outside ASCII is written %s', (_how, url) => {
    const out = redactSecrets(`Loading ${url}`, [], '/home/Paweł Nowak');

    expect(out).not.toContain('Nowak');
    expect(out).toContain('/.config/raven-forge-launcher/cache/a.jar');
  });
});

describe('the home folder in a quoted string', () => {
  it('goes with its backslashes doubled, as JSON and Java write them', () => {
    const out = redactSecrets(
      String.raw`{"gameDir":"C:\\Users\\Jan Kowalski\\AppData\\Roaming\\raven-forge-launcher"}`,
      [],
      String.raw`C:\Users\Jan Kowalski`,
    );
    expect(out).toBe(String.raw`{"gameDir":"~\\AppData\\Roaming\\raven-forge-launcher"}`);
  });
});
