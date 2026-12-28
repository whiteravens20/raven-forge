// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const warnSpy = vi.fn();
const infoSpy = vi.fn();

vi.mock('../src/main/logger', () => ({
  log: {
    warn: (...args: unknown[]) => warnSpy(...args),
    info: (...args: unknown[]) => infoSpy(...args),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const HEADER_BYTES = 8;
const MAX_FRAME_BYTES = 1 << 20;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

interface DecodedFrame {
  op: number;
  length: number;
  payload: unknown;
}

function makeRawFrame(op: number, body: Buffer | string, declaredLength?: number): Buffer {
  const payload = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(declaredLength ?? payload.length, 4);
  return Buffer.concat([header, payload]);
}

function decodeFrames(buf: Buffer): { frames: DecodedFrame[]; rest: Buffer } {
  const frames: DecodedFrame[] = [];
  let cursor = buf;
  while (cursor.length >= HEADER_BYTES) {
    const op = cursor.readInt32LE(0);
    const length = cursor.readInt32LE(4);
    if (cursor.length < HEADER_BYTES + length) break;
    const payload = JSON.parse(
      cursor.subarray(HEADER_BYTES, HEADER_BYTES + length).toString('utf8'),
    ) as unknown;
    frames.push({ op, length, payload });
    cursor = cursor.subarray(HEADER_BYTES + length);
  }
  return { frames, rest: cursor };
}

function waitForFrame(
  sock: net.Socket,
  predicate: (frame: DecodedFrame) => boolean,
): Promise<DecodedFrame> {
  return new Promise((resolve) => {
    let buffer: Buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const { frames, rest } = decodeFrames(buffer);
      buffer = rest;
      for (const frame of frames) {
        if (predicate(frame)) {
          sock.off('data', onData);
          resolve(frame);
          return;
        }
      }
    };
    sock.on('data', onData);
  });
}

// Windows has named pipes in place of sockets in a folder, and those are shared
// with a Discord that may be running.
describe.skipIf(process.platform === 'win32')('onData (handshake framing)', () => {
  const originalPlatform = process.platform;
  const originalXdg = process.env.XDG_RUNTIME_DIR;
  const originalAppId = process.env.RAVENFORGE_DISCORD_APP_ID;

  let tmpDir: string;
  let server: net.Server;
  let sockets: net.Socket[];

  beforeEach(async () => {
    vi.resetModules();
    warnSpy.mockClear();
    infoSpy.mockClear();
    sockets = [];

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-discord-ipc-'));
    Object.defineProperty(process, 'platform', { value: 'linux' });
    process.env.XDG_RUNTIME_DIR = tmpDir;
    process.env.RAVENFORGE_DISCORD_APP_ID = 'test-app-id';

    server = net.createServer((sock) => {
      sockets.push(sock);
    });
    await new Promise<void>((resolve) => {
      server.listen(path.join(tmpDir, 'discord-ipc-0'), resolve);
    });
  });

  afterEach(async () => {
    for (const sock of sockets) {
      sock.destroy();
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });

    Object.defineProperty(process, 'platform', { value: originalPlatform });
    if (originalXdg === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = originalXdg;
    if (originalAppId === undefined) delete process.env.RAVENFORGE_DISCORD_APP_ID;
    else process.env.RAVENFORGE_DISCORD_APP_ID = originalAppId;
  });

  async function runHandshake(respond: (sock: net.Socket) => void | Promise<void>): Promise<void> {
    const mod = await import('../src/core/discord/rich-presence');
    let handlerDone: Promise<void> = Promise.resolve();
    server.once('connection', (sock) => {
      handlerDone = waitForFrame(sock, (frame) => frame.op === 0).then(() => respond(sock));
    });
    const presence = {
      profileName: 'Test Pack',
      minecraftVersion: '1.21.1',
      loader: 'fabric',
      startedAt: 1_700_000_000_000,
    };
    await mod.setGamePresence('profile-1', presence);
    await handlerDone;
  }

  it('rejects a frame declaring a negative length and drops the connection', async () => {
    await runHandshake((sock) => {
      sock.write(makeRawFrame(OP_FRAME, Buffer.alloc(0), -1));
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Discord IPC sent a frame claiming -1 bytes — dropping the connection',
    );
    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: Discord did not complete the handshake, skipping.',
    );
  });

  it('rejects a frame declaring a length above MAX_FRAME_BYTES and drops the connection', async () => {
    const oversized = MAX_FRAME_BYTES + 1;
    await runHandshake((sock) => {
      sock.write(makeRawFrame(OP_FRAME, Buffer.alloc(0), oversized));
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      `Discord IPC sent a frame claiming ${oversized} bytes — dropping the connection`,
    );
    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: Discord did not complete the handshake, skipping.',
    );
  });

  it('accepts a frame with length equal to MAX_FRAME_BYTES without treating it as oversized', async () => {
    const base = '{"evt":"READY"}';
    const padded = base + ' '.repeat(MAX_FRAME_BYTES - Buffer.byteLength(base, 'utf8'));
    await runHandshake((sock) => {
      sock.write(makeRawFrame(OP_FRAME, padded));
    });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith('Discord Rich Presence: showing "Test Pack".');
  });

  it('accepts a zero-length OP_CLOSE frame without warning and drops the connection', async () => {
    await runHandshake((sock) => {
      sock.write(makeRawFrame(OP_CLOSE, Buffer.alloc(0)));
    });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: Discord did not complete the handshake, skipping.',
    );
  });

  it('closes the handshake on OP_CLOSE even when the body is not JSON', async () => {
    await runHandshake((sock) => {
      sock.write(makeRawFrame(OP_CLOSE, 'not json'));
    });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: Discord did not complete the handshake, skipping.',
    );
  });

  it('rejects a frame whose body is not valid JSON and drops the connection', async () => {
    await runHandshake((sock) => {
      sock.write(makeRawFrame(OP_FRAME, '{not json'));
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Discord IPC sent a frame that is not JSON — dropping the connection',
    );
    expect(infoSpy).toHaveBeenCalledWith(
      'Discord Rich Presence: Discord did not complete the handshake, skipping.',
    );
  });

  it('waits for a header and payload split across multiple chunks before settling', async () => {
    const readyFrame = makeRawFrame(OP_FRAME, JSON.stringify({ evt: 'READY' }));
    let sawShowingBeforeFinalByte = true;

    await runHandshake(async (sock) => {
      sock.write(readyFrame.subarray(0, HEADER_BYTES - 1));
      await new Promise<void>((resolve) => setImmediate(resolve));

      sock.write(readyFrame.subarray(HEADER_BYTES - 1, readyFrame.length - 1));
      await new Promise<void>((resolve) => setImmediate(resolve));

      sawShowingBeforeFinalByte = infoSpy.mock.calls.some(
        (call) => call[0] === 'Discord Rich Presence: showing "Test Pack".',
      );
      sock.write(readyFrame.subarray(readyFrame.length - 1));
    });

    expect(sawShowingBeforeFinalByte).toBe(false);
    expect(infoSpy).toHaveBeenCalledWith('Discord Rich Presence: showing "Test Pack".');
  });

  it('replies to OP_PING with OP_PONG carrying the same payload and continues to READY', async () => {
    let pong: DecodedFrame | undefined;
    await runHandshake(async (sock) => {
      const pongPromise = waitForFrame(sock, (frame) => frame.op === OP_PONG);
      const coalesced = Buffer.concat([
        makeRawFrame(OP_PING, JSON.stringify({ nonce: 'ping-1' })),
        makeRawFrame(OP_FRAME, JSON.stringify({ evt: 'READY' })),
      ]);
      sock.write(coalesced);
      pong = await pongPromise;
    });

    expect(pong).toEqual({ op: OP_PONG, length: 18, payload: { nonce: 'ping-1' } });
    expect(infoSpy).toHaveBeenCalledWith('Discord Rich Presence: showing "Test Pack".');
  });

  it('ignores frames whose opcode is not OP_FRAME even if evt is READY', async () => {
    let showedAfterWrongOp = true;
    await runHandshake(async (sock) => {
      const pongPromise = waitForFrame(sock, (frame) => frame.op === OP_PONG);
      sock.write(
        Buffer.concat([
          makeRawFrame(99, JSON.stringify({ evt: 'READY' })),
          makeRawFrame(OP_PING, JSON.stringify({ step: 1 })),
        ]),
      );
      await pongPromise;
      showedAfterWrongOp = infoSpy.mock.calls.some(
        (call) => call[0] === 'Discord Rich Presence: showing "Test Pack".',
      );
      sock.write(makeRawFrame(OP_FRAME, JSON.stringify({ evt: 'READY' })));
    });

    expect(showedAfterWrongOp).toBe(false);
    expect(infoSpy).toHaveBeenCalledWith('Discord Rich Presence: showing "Test Pack".');
  });

  it('ignores OP_FRAME payloads whose evt is not READY, including null', async () => {
    let showedAfterNonReady = true;
    await runHandshake(async (sock) => {
      const pongPromise = waitForFrame(sock, (frame) => frame.op === OP_PONG);
      sock.write(
        Buffer.concat([
          makeRawFrame(OP_FRAME, 'null'),
          makeRawFrame(OP_FRAME, JSON.stringify({ evt: 'ERROR' })),
          makeRawFrame(OP_PING, JSON.stringify({ step: 2 })),
        ]),
      );
      await pongPromise;
      showedAfterNonReady = infoSpy.mock.calls.some(
        (call) => call[0] === 'Discord Rich Presence: showing "Test Pack".',
      );
      sock.write(makeRawFrame(OP_FRAME, JSON.stringify({ evt: 'READY' })));
    });

    expect(showedAfterNonReady).toBe(false);
    expect(infoSpy).toHaveBeenCalledWith('Discord Rich Presence: showing "Test Pack".');
  });
});
