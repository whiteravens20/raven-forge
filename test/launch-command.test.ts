// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  launchArguments,
  serverToJoin,
  type GameCommand,
  type GameSession,
} from '../src/core/minecraft/launch-args';
import type { VersionMeta } from '../src/core/minecraft/types';
import type { Profile } from '../src/shared/ipc-types';

/**
 * The whole command line, from a profile and a version meta.
 *
 * `launch-process.test.ts` reads it off a process that was really started, which
 * takes a shell script and is left out on Windows. What is made of what needs no
 * process, and is held here on every system.
 */

const MAIN = 'net.minecraft.client.main.Main';

const profile: Profile = {
  id: 'p1',
  name: 'Survival',
  minecraftVersion: '1.21.4',
  modLoader: 'vanilla',
  allocatedRamMb: 4096,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const session: GameSession = {
  username: 'Raven',
  uuid: '069a79f4',
  accountType: 'microsoft',
  accessToken: 'a-token',
};

/** A version whose arguments are lists, as they are from 1.13 on. */
const modern = {
  id: 'fabric-loader-1.21.4',
  type: 'release',
  mainClass: MAIN,
  assetIndex: { id: '19' },
  arguments: { game: ['--username', '${auth_player_name}'], jvm: ['-cp', '${classpath}'] },
} as VersionMeta;

/** One whose arguments are a single string, as they were up to 1.12.2. */
const old = {
  ...modern,
  arguments: undefined,
  minecraftArguments: '--username ${auth_player_name}  --session ${auth_session}',
} as VersionMeta;

const line = (
  changes: Partial<Omit<GameCommand, 'profile'>> & { profile?: Partial<Profile> } = {},
): string[] =>
  launchArguments({
    meta: modern,
    session,
    folders: { gameDir: 'game', assetsDir: 'assets', librariesDir: 'libs', nativesDir: 'natives' },
    classpath: ['a.jar', 'client.jar'],
    gameAssets: 'assets/virtual',
    launcherVersion: '0.0.0-test',
    ...changes,
    profile: { ...profile, ...changes.profile },
  });

/** What stands after the main class. */
const gameHalf = (args: string[]) => args.slice(args.indexOf(MAIN) + 1);

describe('the command line of a game', () => {
  it('is the JVM’s arguments, the main class and the game’s, in that order', () => {
    expect(line()).toEqual([
      '-Xmx4096M',
      '-Xms512M',
      '-Djava.library.path=natives',
      '-Dminecraft.launcher.brand=raven-forge',
      '-cp',
      ['a.jar', 'client.jar'].join(path.delimiter),
      MAIN,
      '--username',
      'Raven',
    ]);
  });

  it('starts with no more memory than the profile allows', () => {
    expect(line({ profile: { allocatedRamMb: 256 } }).slice(0, 2)).toEqual([
      '-Xmx256M',
      '-Xms256M',
    ]);
  });

  it('gives the version the last word over the launcher, and the player over both', () => {
    // The JVM keeps the last `-D` of a name.
    const args = line({
      meta: { ...modern, arguments: { game: [], jvm: ['-Dlog=version'] } },
      log4jConfig: '-Dlog=launcher',
      profile: { javaArgs: '-Dlog=player' },
    });
    expect(args.filter((arg) => arg.startsWith('-Dlog='))).toEqual([
      '-Dlog=launcher',
      '-Dlog=version',
      '-Dlog=player',
    ]);
  });

  it('tells a Forge game where the libraries are, and no other', () => {
    const property = '-DlibraryDirectory=libs';
    expect(line({ profile: { modLoader: 'forge' } })).toContain(property);
    for (const modLoader of ['vanilla', 'fabric', 'quilt', 'neoforge'] as const) {
      expect(line({ profile: { modLoader } }), modLoader).not.toContain(property);
    }
  });

  it('hands the classpath to a version that lists no JVM arguments', () => {
    const args = line({ meta: old });
    expect(args[args.indexOf('-cp') + 1]).toBe(['a.jar', 'client.jar'].join(path.delimiter));
  });

  it('gives an old version the window size its arguments have no place for', () => {
    const size = { windowWidth: 1100, windowHeight: 700 };
    expect(gameHalf(line({ meta: old, profile: size })).slice(-4)).toEqual([
      '--width',
      '1100',
      '--height',
      '700',
    ]);
    // Half a size is none, and a newer version says itself where it goes.
    expect(line({ meta: old, profile: { windowWidth: 1100 } })).not.toContain('--width');
    expect(line({ profile: size })).not.toContain('--width');
  });

  it('gives a game that is played offline no session', () => {
    expect(gameHalf(line({ meta: old })).at(-1)).toBe('token:a-token:069a79f4');
    const offline = line({ meta: old, session: { ...session, accessToken: '0' } });
    expect(gameHalf(offline).at(-1)).toBe('-');
  });
});

describe('the server a launch joins', () => {
  const at = (serverIp?: string, serverPort?: number) => ({ ...profile, serverIp, serverPort });

  it('is none unless the launch was asked to join one', () => {
    expect(serverToJoin(at('play.example.com'), undefined)).toBeNull();
    expect(serverToJoin(at('play.example.com'), false)).toBeNull();
    expect(line({ profile: at('play.example.com') })).not.toContain('--server');
  });

  it('is none where the profile names nothing but blanks', () => {
    expect(serverToJoin(at(), true)).toBeNull();
    expect(serverToJoin(at('  '), true)).toBeNull();
  });

  it('is named without the blanks around it, and with a port only when it is one', () => {
    expect(serverToJoin(at(' play.example.com ', 25570), true)).toEqual({
      host: 'play.example.com',
      port: 25570,
    });
    expect(serverToJoin(at('play.example.com', 70_000), true)?.port).toBeUndefined();
  });
});
