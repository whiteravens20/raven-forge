// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Turning a version meta's argument lists into an actual command line.
 *
 * Split out of `game-launcher.ts` because none of it touches the filesystem,
 * the network or a child process: given a version meta and a feature set it is
 * a pure function, and getting the rules wrong here is how a game launches with
 * the wrong classpath or a missing token. That makes it worth testing directly.
 */

import { MAX_GAME_DIMENSION, MIN_GAME_HEIGHT, MIN_GAME_WIDTH } from '../../shared/constants';
import { isServerPort } from '../../shared/profile-draft';
import type { MinecraftAccount, Profile } from '../../shared/ipc-types';
import type { ConditionalArg, Rule, VersionMeta } from './types';

/** A dimension the game could actually be given. */
function usable(value: number | undefined, min: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= MAX_GAME_DIMENSION
  );
}

/**
 * The window size to launch at, or null for "let the game choose".
 *
 * Both or neither, and that rule is Mojang's rather than ours: the version meta
 * gates `--width` and `--height` behind a single `has_custom_resolution`
 * feature. A width with no height is therefore not half a setting — it is no
 * setting at all, and the `${resolution_width}` template variable would quietly
 * pair the one that was set with the 854×480 default for the one that was not.
 *
 * The bounds are re-checked here rather than trusted from the profile because
 * `profiles.json` is read back without being validated: the schema polices what
 * the editor writes, not what a hand-edited file says, and these two numbers go
 * into the game's own argument list.
 */
export function customResolution(
  width: number | undefined,
  height: number | undefined,
): { width: number; height: number } | null {
  if (!usable(width, MIN_GAME_WIDTH) || !usable(height, MIN_GAME_HEIGHT)) return null;
  return { width, height };
}

/** Mojang's own platform names, which differ from Node's on two of three. */
export function getMojangOsName(platform: NodeJS.Platform = process.platform): string {
  switch (platform) {
    case 'win32':
      return 'windows';
    case 'darwin':
      return 'osx';
    default:
      return 'linux';
  }
}

/** Mojang's names for the processor, as its rules spell them. */
function mojangArch(arch: string = process.arch): string {
  return arch === 'ia32' ? 'x86' : arch;
}

/** The machine a rule is asked about. The default is this one. */
export interface RuleHost {
  osName: string;
  arch: string;
}

const thisHost = (): RuleHost => ({ osName: getMojangOsName(), arch: mojangArch() });

/**
 * Every condition on a rule must hold; an unknown feature is off, not ignored.
 *
 * `os.version` is the one condition not evaluated. Mojang has used two patterns
 * for it: `^10\.` on Windows, which holds on every Windows this launcher runs
 * on, and one for OS X 10.5. Evaluating it would mean compiling a pattern that
 * arrives as JSON off the network, for an answer that cannot differ.
 */
export function ruleMatches(
  rule: Rule,
  features: Record<string, boolean>,
  host: RuleHost = thisHost(),
): boolean {
  if (rule.os?.name && rule.os.name !== host.osName) return false;
  // Read as "any processor" before this, so the `-Xss1M` meant for 32-bit
  // Windows went onto every command line.
  if (rule.os?.arch && rule.os.arch !== host.arch) return false;
  for (const [name, required] of Object.entries(rule.features ?? {})) {
    if ((features[name] ?? false) !== required) return false;
  }
  return true;
}

/**
 * Whether a list of rules lets something through: an argument, or a library.
 *
 * Later matching rules override earlier ones, so a disallow can veto; nothing
 * matching at all means no.
 */
export function rulesAllow(
  rules: Rule[],
  features: Record<string, boolean> = {},
  host: RuleHost = thisHost(),
): boolean {
  let allowed = false;
  for (const rule of rules) {
    if (ruleMatches(rule, features, host)) allowed = rule.action === 'allow';
  }
  return allowed;
}

export function resolveConditionalArgs(
  args: Array<string | ConditionalArg>,
  features: Record<string, boolean>,
  host: RuleHost = thisHost(),
): string[] {
  const result: string[] = [];
  for (const arg of args) {
    if (typeof arg === 'string') {
      result.push(arg);
      continue;
    }
    if (rulesAllow(arg.rules, features, host)) {
      if (Array.isArray(arg.value)) result.push(...arg.value);
      else result.push(arg.value);
    }
  }
  return result;
}

/** The feature a version's own arguments keep `--quickPlayMultiplayer` behind. */
export const JOINS_BY_QUICK_PLAY = 'is_quick_play_multiplayer';

/**
 * Whether a version is told which server to join with `--quickPlayMultiplayer`.
 *
 * Minecraft 1.20 brought that option in and took `--server` and `--port` out,
 * and the game says nothing about an option it does not know. So the old pair,
 * handed to a newer game, was a quick connect that started the game and joined
 * nothing — on every version from 1.20 on.
 *
 * A version that takes the new option lists it among its own arguments, behind
 * a feature a launcher switches on. The version is asked, then, and no table of
 * release numbers is kept.
 */
export function takesQuickPlayMultiplayer(
  args: Array<string | ConditionalArg> | undefined,
): boolean {
  return (args ?? []).some(
    (arg) =>
      typeof arg !== 'string' &&
      arg.rules.some((rule) => rule.features?.[JOINS_BY_QUICK_PLAY] === true),
  );
}

/**
 * A server as the one argument `--quickPlayMultiplayer` takes: the address,
 * and after a colon the port when the profile names one.
 *
 * An address that already ends in a port is left as it is. A bare IPv6 address
 * is given its brackets first, without which the port would read as one more
 * group of it.
 */
export function quickPlayAddress(host: string, port: number | undefined): string {
  if (port === undefined) return host;
  const colons = host.split(':').length - 1;
  if (host.startsWith('[')) return host.includes(']:') ? host : `${host}:${port}`;
  if (colons === 1) return host;
  return colons > 1 ? `[${host}]:${port}` : `${host}:${port}`;
}

/**
 * Split a line of JVM arguments the way a shell would: on blanks, except inside
 * quotes, which group and are then dropped.
 *
 * Splitting on every blank turned `-Dname="a b"` into two arguments, and the
 * second of them — `b"` — landed where the JVM expects the main class.
 */
export function splitArguments(line: string): string[] {
  const args: string[] = [];
  let current = '';
  let started = false;
  let quote: string | null = null;
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(current);
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

export function substituteVars(args: string[], vars: Record<string, string>): string[] {
  return args.map((arg) => arg.replace(/\$\{(\w+)}/g, (_, key: string) => vars[key] ?? ''));
}

// ── The whole command line ─────────────────────────────────

/** Who a game is started as. */
export interface GameSession {
  username: string;
  uuid: string;
  accountType: MinecraftAccount['type'];
  /** The Minecraft session token, or the `0` the game accepts when it is played offline. */
  accessToken: string;
}

/** Where a game finds its things. */
export interface GameFolders {
  gameDir: string;
  assetsDir: string;
  librariesDir: string;
  nativesDir: string;
}

/** Everything a command line is made from. */
export interface GameCommand {
  profile: Profile;
  meta: VersionMeta;
  session: GameSession;
  folders: GameFolders;
  /** The libraries and the client jar, in the order they are searched. */
  classpath: string[];
  /** The folder the versions up to 1.7.2 find their assets in by name. */
  gameAssets: string;
  /** Whether the game joins the profile's server as it starts. */
  quickConnect?: boolean;
  /** The argument that points an old log4j at a safe configuration, where one is needed. */
  log4jConfig?: string;
  launcherVersion: string;
}

/** A server to join, with the port only where the profile names one. */
export interface JoinedServer {
  host: string;
  port: number | undefined;
}

interface WindowSize {
  width: number;
  height: number;
}

/**
 * The server a quick connect joins, or null when the launch joins none.
 *
 * The address is taken without the blanks it may have been pasted with, which
 * the game would look up as part of the name; and a port only when it is one,
 * since the profile list is read back without the editor's say and both ways of
 * telling the game hand it on as it stands.
 */
export function serverToJoin(
  profile: Profile,
  quickConnect: boolean | undefined,
): JoinedServer | null {
  const host = quickConnect && profile.serverIp?.trim();
  if (!host) return null;
  const port =
    profile.serverPort !== undefined && isServerPort(profile.serverPort)
      ? profile.serverPort
      : undefined;
  return { host, port };
}

/**
 * Launcher features the version meta may gate arguments on. Anything absent
 * counts as false, which is what keeps unsupported modes switched off.
 *
 * Of quick play only the multiplayer half is ever on: it is how a version from
 * 1.20 on is told which server to join. The log file `--quickPlayPath` asks for
 * is something this launcher never reads, so it is never asked for.
 */
function launchFeatures(
  hasCustomResolution: boolean,
  joinsByQuickPlay: boolean,
): Record<string, boolean> {
  return {
    is_demo_user: false,
    has_custom_resolution: hasCustomResolution,
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    [JOINS_BY_QUICK_PLAY]: joinsByQuickPlay,
    is_quick_play_realms: false,
  };
}

const classpathSeparator = (): string => (process.platform === 'win32' ? ';' : ':');

/** What the placeholders in a version's own arguments stand for. */
function templateVariables(
  { profile, meta, session, folders, classpath, gameAssets, launcherVersion }: GameCommand,
  server: JoinedServer | null,
  resolution: WindowSize | null,
): Record<string, string> {
  const { username, uuid, accessToken, accountType } = session;
  return {
    auth_player_name: username,
    // The Minecraft version, not the merged profile id. Forge and NeoForge
    // build `-DignoreList=client-extra,${version_name}.jar` out of this to keep
    // the *vanilla* jar off the module path, and that jar is named after the
    // Minecraft version. Using the profile id here launches a modded instance
    // that loads the unpatched client alongside the patched one.
    version_name: profile.minecraftVersion,
    game_directory: folders.gameDir,
    assets_root: folders.assetsDir,
    assets_index_name: meta.assetIndex.id,
    auth_uuid: uuid,
    auth_access_token: accessToken,
    // The three the versions up to 1.7.2 are started with. They take the token
    // and the profile as one argument, find their assets by name in a folder of
    // their own, and — up to 1.8.9 — expect a JSON object of account properties
    // where an empty string is not one.
    auth_session: accessToken === '0' ? '-' : `token:${accessToken}:${uuid}`,
    game_assets: gameAssets,
    user_properties: '{}',
    clientid: '',
    auth_xuid: '',
    user_type: accountType === 'microsoft' ? 'msa' : 'legacy',
    version_type: meta.type,
    natives_directory: folders.nativesDir,
    launcher_name: 'raven-forge',
    // The build's own version, not a literal that stops being true the first
    // time package.json is bumped without this line.
    launcher_version: launcherVersion,
    classpath: classpath.join(classpathSeparator()),
    // Forge and NeoForge assemble an absolute `--module-path` from these two.
    // Leaving them out substitutes the empty string and the game dies with a
    // module-resolution error that names none of this.
    library_directory: folders.librariesDir,
    classpath_separator: classpathSeparator(),
    // Resolution. The defaults are the game's own, and are what the feature
    // gate above leaves unused: with no custom size these variables are never
    // substituted into anything.
    resolution_width: String(resolution?.width ?? 854),
    resolution_height: String(resolution?.height ?? 480),
    // Likewise unused unless the feature is on, which it is only with a server.
    quickPlayMultiplayer: server === null ? '' : quickPlayAddress(server.host, server.port),
  };
}

/** What the JVM is told, up to the main class. */
function jvmArguments(
  { profile, meta, folders, log4jConfig }: GameCommand,
  features: Record<string, boolean>,
  vars: Record<string, string>,
): string[] {
  const args: string[] = [
    `-Xmx${profile.allocatedRamMb}M`,
    `-Xms${Math.min(profile.allocatedRamMb, 512)}M`,
    `-Djava.library.path=${folders.nativesDir}`,
    '-Dminecraft.launcher.brand=raven-forge',
  ];

  // Ahead of the version's own arguments and the profile's, because the last
  // `-D` for a property is the one the JVM keeps: a loader or a player that
  // names a logging configuration of their own still gets it.
  if (log4jConfig) args.push(log4jConfig);

  // Forge's first builds on its own bootstrap — both there are for 1.20.3, and
  // the first for 1.20.4 — look for the libraries in a `libraries` folder under
  // wherever they were started, unless this says otherwise. Mojang's launcher
  // starts the game in the folder that has one; here the game is started in the
  // profile's own, and those builds stopped on "Library directory: `libraries`
  // does not exist". Every other Forge profile sets the property itself, to the
  // same place, and being later on the line that is the one that counts.
  if (profile.modLoader === 'forge') args.push(`-DlibraryDirectory=${folders.librariesDir}`);

  if (meta.arguments?.jvm) {
    args.push(...substituteVars(resolveConditionalArgs(meta.arguments.jvm, features), vars));
  } else {
    // Legacy fallback
    args.push('-cp', vars.classpath);
  }

  // Custom JVM args from profile
  if (profile.javaArgs) args.push(...splitArguments(profile.javaArgs));
  return args;
}

/** What the game itself is told, after the main class. */
function gameArguments(
  { meta }: GameCommand,
  features: Record<string, boolean>,
  vars: Record<string, string>,
  resolution: WindowSize | null,
): string[] {
  if (meta.arguments?.game) {
    return substituteVars(resolveConditionalArgs(meta.arguments.game, features), vars);
  }
  if (!meta.minecraftArguments) return [];
  // Legacy format
  const args = substituteVars(meta.minecraftArguments.split(/\s+/), vars);
  // The pre-1.13 argument string has no conditional section, so nothing in it
  // ever carried the resolution — the feature flag above reaches modern
  // metas only. Without this the setting silently does nothing on the older
  // versions, which are exactly the ones people run in a small window.
  if (resolution) {
    args.push('--width', String(resolution.width), '--height', String(resolution.height));
  }
  return args;
}

/** The arguments a game is started with: the JVM's, the main class, the game's. */
export function launchArguments(command: GameCommand): string[] {
  const { profile, meta } = command;
  const resolution = customResolution(profile.windowWidth, profile.windowHeight);
  const server = serverToJoin(profile, command.quickConnect);
  const joinsByQuickPlay = server !== null && takesQuickPlayMultiplayer(meta.arguments?.game);
  const features = launchFeatures(resolution !== null, joinsByQuickPlay);
  const vars = templateVariables(command, server, resolution);

  const args = [
    ...jvmArguments(command, features, vars),
    meta.mainClass,
    ...gameArguments(command, features, vars, resolution),
  ];

  // Quick connect on a version from before 1.20. A later one was told above,
  // by the argument it lists for it, and would take these two without a word
  // and join nothing.
  if (server !== null && !joinsByQuickPlay) {
    args.push('--server', server.host);
    if (server.port !== undefined) args.push('--port', String(server.port));
  }
  return args;
}
