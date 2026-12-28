// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import { isAuthOutage } from '../src/core/auth/auth-errors';

/**
 * A network that answers in the place of the sign-in service.
 *
 * In a hotel or at a school every address leads to the network's own page
 * until somebody has signed in there, and a filter puts its own certificate in
 * front of whatever it looks into. Either way something answered and it was
 * not the service, which has said nothing about the account.
 */
describe('an answer from something that is not the sign-in service', () => {
  it('is no word about the account when a page that is not the service answers', async () => {
    // The page speaks plain http, whatever it was asked for.
    const page = http.createServer((_req, res) => res.end('Welcome! Please accept our terms.'));
    await new Promise<void>((resolve) => page.listen(0, '127.0.0.1', resolve));
    const { port } = page.address() as AddressInfo;

    const err = await fetch(`https://127.0.0.1:${port}/token`).catch((e: unknown) => e);
    await new Promise<void>((resolve) => page.close(() => resolve()));

    expect(err).toBeInstanceOf(TypeError);
    expect(isAuthOutage(err)).toBe(true);
  });

  it.each([
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'ERR_TLS_CERT_ALTNAME_INVALID',
  ])('is no word about the account when what answers has the wrong certificate: %s', (code) => {
    const refused = Object.assign(new Error('the handshake failed'), { code });
    expect(isAuthOutage(new TypeError('fetch failed', { cause: refused }))).toBe(true);
  });
});
