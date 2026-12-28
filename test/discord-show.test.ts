// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import type { GamePresence } from '../src/core/discord/rich-presence';

const HEADER_BYTES = 8;
const OP_FRAME = 1;

const samplePresence: GamePresence = {
  profileName: 'Survival',
  minecraftVersion: '1.21.1',
  loader: 'Fabric',
  startedAt: 1_700_000_000_000,
};

interface FakeSocket extends EventEmitter {
  write: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
}

function createFakeSocket(): FakeSocket {
  const sock = new EventEmitter() as FakeSocket;
  sock.write = vi.fn();
  sock.destroy = vi.fn();
  sock.end = vi.fn();
  return sock;
}

function decodeFrame(frame: Buffer): { op: number; payload: Record<string, unknown> } {
  return {
    op: frame.readInt32LE(0),
    payload: JSON.parse(frame.subarray(HEADER_BYTES).toString('utf8')) as Record<string, unknown>,
  };
}

async function loadModule(appId: string) {
  vi.resetModules();
  process.env.RAVENFORGE_DISCORD_APP_ID = appId;
  const loggerMod = await import('../src/main/logger');
  const presenceMod = await import('../src/core/discord/rich-presence');
  const infoSpy = vi.spyOn(loggerMod.log, 'info').mockImplementation(() => {});
  return { ...presenceMod, infoSpy };
}

describe('show (via setGamePresence)', () => {
  const originalAppId = process.env.RAVENFORGE_DISCORD_APP_ID;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalAppId === undefined) delete process.env.RAVENFORGE_DISCORD_APP_ID;
    else process.env.RAVENFORGE_DISCORD_APP_ID = originalAppId;
  });

  it('skips and logs when no application ID is configured', async () => {
    const { setGamePresence, infoSpy } = await loadModule('');
    const connectSpy = vi.spyOn(net, 'createConnection');

    await setGamePresence('p1', samplePresence);

    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: no application ID compiled in, skipping.',
    );
    expect(connectSpy).not.toHaveBeenCalled();
  });

  it('skips and logs when no Discord IPC socket answers', async () => {
    const { setGamePresence, infoSpy } = await loadModule('1234567890');
    vi.spyOn(net, 'createConnection').mockImplementation(() => {
      const sock = createFakeSocket();
      queueMicrotask(() => sock.emit('error', new Error('ENOENT')));
      return sock as unknown as net.Socket;
    });

    await setGamePresence('p1', samplePresence);

    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: no Discord IPC socket found, skipping.',
    );
  });

  it('destroys the socket and logs when the handshake fails', async () => {
    const { setGamePresence, infoSpy } = await loadModule('1234567890');
    const sock = createFakeSocket();
    sock.write.mockImplementation(() => {
      queueMicrotask(() => sock.emit('close'));
      return true;
    });
    vi.spyOn(net, 'createConnection').mockImplementation(() => {
      queueMicrotask(() => sock.emit('connect'));
      return sock as unknown as net.Socket;
    });

    await setGamePresence('p1', samplePresence);

    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: Discord did not complete the handshake, skipping.',
    );
    expect(sock.destroy).toHaveBeenCalledTimes(1);
  });

  it('hides the status when the newest session has no presence', async () => {
    const { setGamePresence, encodeFrame, infoSpy } = await loadModule('1234567890');
    const sock = createFakeSocket();
    sock.write.mockImplementation((chunk: Buffer) => {
      const { payload } = decodeFrame(chunk);
      if (payload.cmd !== 'SET_ACTIVITY') {
        queueMicrotask(() => {
          sock.emit('data', encodeFrame(OP_FRAME, { cmd: 'DISPATCH', evt: 'READY', data: {} }));
        });
      }
      return true;
    });
    vi.spyOn(net, 'createConnection').mockImplementation(() => {
      queueMicrotask(() => sock.emit('connect'));
      return sock as unknown as net.Socket;
    });

    await setGamePresence('p1', undefined as unknown as GamePresence);

    expect(sock.end).toHaveBeenCalledTimes(1);
    expect(infoSpy).not.toHaveBeenCalledWith(expect.stringContaining('showing'));
  });

  it('logs the error message and disconnects when sending throws an Error', async () => {
    const { setGamePresence, encodeFrame, infoSpy } = await loadModule('1234567890');
    const sock = createFakeSocket();
    sock.write.mockImplementation((chunk: Buffer) => {
      const { payload } = decodeFrame(chunk);
      if (payload.cmd === 'SET_ACTIVITY') {
        throw new Error('EPIPE');
      }
      queueMicrotask(() => {
        sock.emit('data', encodeFrame(OP_FRAME, { cmd: 'DISPATCH', evt: 'READY', data: {} }));
      });
      return true;
    });
    vi.spyOn(net, 'createConnection').mockImplementation(() => {
      queueMicrotask(() => sock.emit('connect'));
      return sock as unknown as net.Socket;
    });

    await setGamePresence('p1', samplePresence);

    expect(infoSpy).toHaveBeenCalledWith('Discord Rich Presence: not shown (EPIPE).');
    expect(sock.destroy).toHaveBeenCalledTimes(1);
  });

  it('logs the raw value and disconnects when sending throws a non-Error', async () => {
    const { setGamePresence, encodeFrame, infoSpy } = await loadModule('1234567890');
    const sock = createFakeSocket();
    sock.write.mockImplementation((chunk: Buffer) => {
      const { payload } = decodeFrame(chunk);
      if (payload.cmd === 'SET_ACTIVITY') {
        throw 'plain failure';
      }
      queueMicrotask(() => {
        sock.emit('data', encodeFrame(OP_FRAME, { cmd: 'DISPATCH', evt: 'READY', data: {} }));
      });
      return true;
    });
    vi.spyOn(net, 'createConnection').mockImplementation(() => {
      queueMicrotask(() => sock.emit('connect'));
      return sock as unknown as net.Socket;
    });

    await setGamePresence('p1', samplePresence);

    expect(infoSpy).toHaveBeenCalledWith('Discord Rich Presence: not shown (plain failure).');
    expect(sock.destroy).toHaveBeenCalledTimes(1);
  });
});
