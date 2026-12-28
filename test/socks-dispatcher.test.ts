// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { describe, it, expect, afterEach } from 'vitest';
import { request } from 'undici';
import { createSocksDispatcher } from '../src/core/net/socks-dispatcher';

/**
 * A request through a SOCKS proxy, over real sockets: a server, and a proxy in
 * front of it that speaks as much of SOCKS5 as one connection takes.
 */

const servers: net.Server[] = [];

async function listen(server: net.Server, host: string): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  return (server.address() as AddressInfo).port;
}

/** Whether this computer has the address at all; not every container does. */
const hasIpv6 = await new Promise<boolean>((resolve) => {
  const probe = net.createServer();
  probe.once('error', () => resolve(false));
  probe.listen(0, '::1', () => probe.close(() => resolve(true)));
});

/** Takes the greeting and the request, and joins the socket to `target`. */
function socksProxy(target: number): net.Server {
  return net.createServer((client) => {
    client.once('data', () => {
      client.write(Buffer.from([5, 0]));
      client.once('data', () => {
        const upstream = net.connect(target, '127.0.0.1', () => {
          client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          client.pipe(upstream).pipe(client);
        });
        upstream.on('error', () => client.destroy());
      });
    });
    client.on('error', () => undefined);
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

describe('createSocksDispatcher', () => {
  it.each(hasIpv6 ? ['127.0.0.1', '::1'] : ['127.0.0.1'])(
    'reaches a server through a proxy at %s',
    async (host) => {
      const site = await listen(
        http.createServer((_req, res) => res.end('through the proxy')),
        '127.0.0.1',
      );
      const proxy = await listen(socksProxy(site), host);
      const dispatcher = createSocksDispatcher(
        `socks5://${host.includes(':') ? `[${host}]` : host}:${proxy}`,
      );

      const answer = await request('http://behind.example/', { dispatcher });

      expect(await answer.body.text()).toBe('through the proxy');
      await dispatcher.close();
    },
  );
});
