// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

// One file per crash, containing everything a bug report needs and nothing
// that identifies the player. See `writeCrashReport` for what "nothing" means.

import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { app } from 'electron';
import { log } from '../../main/logger';
import { paths } from '../config/paths';
import { shareableAddress } from '../util/shareable-address';
import type { Profile } from '../../shared/ipc-types';

/** How many crash files to keep before the oldest start being deleted. */
const KEEP_REPORTS = 20;

/** Lines of Minecraft's own crash report to quote. The exception is at the top. */
const MC_CRASH_LINES = 300;

/**
 * A Microsoft session token, wherever it turns up.
 *
 * The launcher passes one to the game as `--accessToken`, and a mod that logs
 * its arguments — or a stack trace that includes them — puts it in the game
 * output this report quotes. It is a live credential to the player's Minecraft
 * account, and the whole point of this file is that it can be attached to a
 * public issue without thinking about it.
 */
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

/** The same thing again, for a token that is not a JWT and would survive above. */
const CREDENTIAL_ARG_PATTERN =
  /(--(?:accessToken|clientId|xuid|uuid|username|session)[=\s]+)(\S+)/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every way a known value is written.
 *
 * An account's UUID comes from Minecraft Services without dashes and is printed
 * by the game, and by most mods, with them. Matching only the spelling the
 * launcher holds left the other one in the report.
 */
function spellings(secret: string): string[] {
  const bare = secret.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(bare)) return [secret];
  const dashed = [
    bare.slice(0, 8),
    bare.slice(8, 12),
    bare.slice(12, 16),
    bare.slice(16, 20),
    bare.slice(20),
  ].join('-');
  return [bare, dashed];
}

/**
 * The home directory in every spelling a path is printed in.
 *
 * As the system has it; with slashes for backslashes, which is how Java writes a
 * Windows path in a URL; with every backslash twice, as in a quoted string. And
 * each letter as its bytes: a URL has `%20` for a blank, and Java writes `ł` as
 * `%C5%82` in one of its two ways of making one. An account called "Jan Kowalski"
 * was in every report that said where a jar had been loaded from, which Fabric,
 * Forge and Mixin all say at every start.
 */
function homeSpellings(home: string): RegExp {
  const letters = [...home].map((letter) => {
    if (letter === '\\') return '(?:\\\\{1,2}|/)';
    const bytes = [...Buffer.from(letter, 'utf-8')].map((byte) => `%${byte.toString(16)}`).join('');
    return `(?:${escapeRegExp(letter)}|${bytes})`;
  });
  return new RegExp(letters.join(''), 'gi');
}

/**
 * Strip credentials and personal details out of anything before it is written.
 *
 * `secrets` are the values this launch is known to have used — the access
 * token, the account UUID, the player name. They are matched literally because
 * a UUID pattern also matches half the identifiers a modded game logs, and a
 * player name is whatever the player chose.
 *
 * Values shorter than three characters are skipped: a two-letter player name
 * would otherwise redact a substring of every other word in the log and leave
 * behind something nobody can read.
 */
export function redactSecrets(
  text: string,
  secrets: string[] = [],
  home: string = os.homedir(),
): string {
  let out = text.replace(JWT_PATTERN, '<redacted>').replace(CREDENTIAL_ARG_PATTERN, '$1<redacted>');

  for (const secret of secrets.flatMap(spellings)) {
    if (secret.length < 3) continue;
    out = out.replace(new RegExp(escapeRegExp(secret), 'gi'), '<redacted>');
  }

  // Windows puts the account name in every absolute path — `C:\Users\Jan
  // Kowalski\AppData\…` — and so does a Linux home directory. The paths still
  // have to be readable to be useful, so only the home prefix goes.
  if (home.length >= 3) out = out.replace(homeSpellings(home), '~');

  return out;
}

/**
 * Take the session token out of a line of game output, and nothing else.
 *
 * `redactSecrets` is for a file that is about to be published. This is for what
 * the launcher keeps and shows while the game runs — its own log, the live
 * console, the tail an exit card quotes — where the player's name and their
 * home directory are theirs to read, and the token is still nobody's business:
 * Minecraft 1.8.9 prints `(Session ID is token:<token>:<uuid>)` on every start,
 * and that line used to be copied into `main.log` as it came.
 *
 * The token itself is matched as well as the JWT shape, so that none of this
 * rests on what a token happens to look like. The same length floor as above
 * keeps the `0` an offline launch passes from blanking every zero in the output.
 */
export function redactTokens(line: string, accessToken: string): string {
  const out = line.replace(JWT_PATTERN, '<redacted>');
  return accessToken.length < 3 ? out : out.replaceAll(accessToken, '<redacted>');
}

export interface CrashReportInput {
  profile: Profile;
  exitCode: number;
  /**
   * The signal that killed the process, when one did. There is no exit code
   * then, and `exitCode` holds only the placeholder the exit card is given.
   */
  signal?: NodeJS.Signals | null;
  playTimeMinutes: number;
  /** The game's last output, as `getLogTail` returned it. */
  logTail: string[];
  /** Set when the process never started at all, in which case it is the whole finding. */
  spawnError?: string;
  /**
   * False when the profile's loader build is not one the launcher offers for
   * its Minecraft version — a build a pack named, as a rule. It is the first
   * thing to know about a game that would not start, and nothing else in the
   * report says it. Undefined when that could not be told.
   */
  loaderBuildOffered?: boolean;
  /** Where the game actually ran — a profile can point somewhere else entirely. */
  gameDir: string;
  java: { path: string; version?: number; vendor?: string };
  accountType: string;
  /** Whether this particular launch went online, which is not the global setting. */
  offlineLaunch: boolean;
  /** Values to redact — token, UUID, player name. See `redactSecrets`. */
  secrets: string[];
  /**
   * The game's own crash file, already read by the caller.
   *
   * The exit handler has to read it before it can tell a crash from a shutdown
   * that overran, so it hands the result over rather than have this read the
   * same file a second time. Absent when the process never started.
   */
  minecraftCrash?: { file: string; content: string };
}

function field(label: string, value: string | number | undefined | null): string {
  return `${label}: ${value === undefined || value === null || value === '' ? '—' : value}`;
}

/**
 * Minecraft's own description for "the window closed, but the JVM would not".
 *
 * After the main loop ends, the client starts a watchdog; if the process is
 * still alive when it fires, the watchdog dumps every thread, writes this crash
 * report and halts the JVM — which reaches the launcher as a non-zero exit.
 *
 * The session was already over by then. It is almost always a mod that left a
 * non-daemon thread pool running, so the JVM had nothing left to do and no
 * permission to leave, and nothing the player did or lost has anything to do
 * with it. See `isShutdownWatchdogCrash`.
 */
const SHUTDOWN_WATCHDOG_DESCRIPTION = 'Client shutdown from post-main';

/**
 * Whether the game's crash file is the shutdown watchdog rather than a crash.
 *
 * Matched on Mojang's own description string, not on the exit code: the code is
 * just `halt()`'s argument and says nothing about why. A real crash that
 * happened to use the same code still reports as one.
 */
export function isShutdownWatchdogCrash(minecraftCrash?: { content: string }): boolean {
  return minecraftCrash?.content.includes(SHUTDOWN_WATCHDOG_DESCRIPTION) ?? false;
}

/**
 * The game's own crash report for this run, if it wrote one.
 *
 * Minecraft writes these itself and they carry the actual exception, which the
 * launcher's stdout tail often does not — a crash during startup can end with
 * nothing more informative than a stack trace scrolled past. Only files touched
 * since the game started count; the directory keeps old ones forever, and the
 * one from last month is worse than none.
 */
export async function readMinecraftCrash(
  gameDir: string,
  startedAt: number,
): Promise<{ file: string; content: string } | undefined> {
  const dir = path.join(gameDir, 'crash-reports');
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return undefined;
  }

  let newest: { file: string; mtimeMs: number } | undefined;
  for (const entry of entries) {
    if (!entry.endsWith('.txt')) continue;
    try {
      const stat = await fs.stat(path.join(dir, entry));
      if (stat.mtimeMs < startedAt) continue;
      if (!newest || stat.mtimeMs > newest.mtimeMs) newest = { file: entry, mtimeMs: stat.mtimeMs };
    } catch {
      // Raced with the game deleting it, or unreadable. Either way, not this one.
    }
  }
  if (!newest) return undefined;

  try {
    const raw = await fs.readFile(path.join(dir, newest.file), 'utf-8');
    const lines = raw.split(/\r?\n/);
    const content =
      lines.length > MC_CRASH_LINES
        ? [
            ...lines.slice(0, MC_CRASH_LINES),
            `… ${lines.length - MC_CRASH_LINES} more lines in ${newest.file}`,
          ].join('\n')
        : raw;
    return { file: newest.file, content };
  } catch {
    return undefined;
  }
}

/** The mods that were actually in the game directory, by file name. */
async function listMods(gameDir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(path.join(gameDir, 'mods'));
    return entries.filter((e) => e.endsWith('.jar')).sort();
  } catch {
    return [];
  }
}

export function buildCrashReport(input: CrashReportInput, mods: string[]): string {
  const { profile, minecraftCrash } = input;
  const sections: string[] = [];

  sections.push(
    [
      '# Raven Forge crash report',
      '',
      'Generated automatically when the game exited with an error. Access tokens,',
      'the account UUID, the player name, the home directory, and the login and',
      'query of the pack address have been replaced with `<redacted>` — read it',
      'through before attaching it anyway.',
      '',
      '## Launcher',
      field('Version', app.getVersion()),
      field('Platform', `${process.platform} ${process.arch}`),
      field('OS', `${os.type()} ${os.release()}`),
      field(
        'Electron / Chrome / Node',
        `${process.versions.electron ?? '—'} / ${process.versions.chrome ?? '—'} / ${process.versions.node}`,
      ),
      field('System RAM', `${Math.round(os.totalmem() / 1024 / 1024)} MB`),
    ].join('\n'),
  );

  sections.push(
    [
      '## Profile',
      field('Minecraft', profile.minecraftVersion),
      field(
        'Mod loader',
        profile.modLoader === 'vanilla'
          ? 'vanilla'
          : `${profile.modLoader} ${profile.modLoaderVersion ?? '(version not recorded)'}` +
              (input.loaderBuildOffered === false
                ? ' — not a build the launcher offers for this Minecraft version'
                : ''),
      ),
      field(
        'Java',
        `${input.java.version ?? 'unknown version'} — ${input.java.vendor ?? 'not managed by the launcher'} — ${input.java.path}`,
      ),
      field('Allocated RAM', `${profile.allocatedRamMb} MB`),
      field('Custom JVM args', profile.javaArgs),
      field('Manifest', profile.manifestUrl && shareableAddress(profile.manifestUrl)),
      field('Game directory', input.gameDir),
      field(
        'Account type',
        `${input.accountType}${input.offlineLaunch ? ' (launched offline)' : ''}`,
      ),
    ].join('\n'),
  );

  sections.push(
    [
      '## Exit',
      field('Exit code', input.signal ? null : input.exitCode),
      // Which signal is most of the diagnosis: SIGKILL is usually the kernel's
      // out-of-memory killer, SIGSEGV and SIGABRT a native library or the JVM.
      ...(input.signal ? [field('Killed by signal', input.signal)] : []),
      field('Played', `${input.playTimeMinutes} min`),
      ...(input.spawnError ? [field('The process never started', input.spawnError)] : []),
    ].join('\n'),
  );

  sections.push(
    mods.length > 0
      ? `## Mods (${mods.length})\n\n${mods.join('\n')}`
      : '## Mods\n\nNo jars in the mods directory.',
  );

  if (minecraftCrash) {
    sections.push(
      `## Minecraft crash report (${minecraftCrash.file})\n\n\`\`\`\n${minecraftCrash.content}\n\`\`\``,
    );
  }

  sections.push(
    input.logTail.length > 0
      ? `## Last ${input.logTail.length} lines of game output\n\n\`\`\`\n${input.logTail.join('\n')}\n\`\`\``
      : '## Game output\n\nThe game produced no output before it exited.',
  );

  // The address is given above as it can be shared; this is for anywhere else
  // the report quotes it whole.
  let report = `${sections.join('\n\n')}\n`;
  if (profile.manifestUrl) {
    report = report.replaceAll(profile.manifestUrl, shareableAddress(profile.manifestUrl));
  }
  return redactSecrets(report, input.secrets);
}

/** `White Ravens Classic` → `white-ravens-classic`, for use in a file name. */
function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'profile'
  );
}

/** `2026-08-07T15:46:31.129Z` → `20260807-154631`. */
function stamp(at: number): string {
  return new Date(at).toISOString().replace(/[-:]/g, '').replace(/T/, '-').slice(0, 15);
}

/** A name `writeCrashReport` gives a file, with the stamp it ends in captured. */
const REPORT_NAME = /^crash-.*-(\d{8}-\d{6})\.txt$/;

/**
 * Delete all but the newest `KEEP_REPORTS` files, so this never grows forever.
 *
 * Newest by the stamp the name ends in, which sorts as text in the order it
 * was written. Sorting the whole name does not: the profile comes first in it,
 * so every report for "Classic" sorted before every one for "Raven Forge"
 * whatever their dates, and with twenty of the second on disk the first crash
 * of the other profile deleted its own report — the file just written, which
 * the exit card was about to offer.
 *
 * A file that is not named this way was not put here by the launcher, and is
 * neither counted nor removed.
 */
async function prune(dir: string): Promise<void> {
  const reports = (await fs.readdir(dir))
    .map((name) => ({ name, stamp: REPORT_NAME.exec(name)?.[1] ?? '' }))
    .filter((report) => report.stamp !== '')
    .sort((a, b) => a.stamp.localeCompare(b.stamp));
  for (const stale of reports.slice(0, Math.max(0, reports.length - KEEP_REPORTS))) {
    await fs.rm(path.join(dir, stale.name), { force: true });
  }
}

/**
 * Write the report and answer with its path.
 *
 * Never throws: this runs on the way out of a crashed launch, and failing to
 * write a diagnostic must not turn into a second failure on top of the one the
 * player is already looking at. A problem here is logged and the caller simply
 * gets no path, which the UI reads as "no report to offer".
 */
export async function writeCrashReport(input: CrashReportInput): Promise<string | undefined> {
  try {
    const mods = await listMods(input.gameDir);

    const dir = paths.crashReportsDir;
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `crash-${slug(input.profile.name)}-${stamp(Date.now())}.txt`);
    await fs.writeFile(file, buildCrashReport(input, mods), 'utf-8');
    await prune(dir);

    log.info(`Wrote crash report for ${input.profile.name} to ${file}`);
    return file;
  } catch (err) {
    log.warn('Could not write a crash report:', err);
    return undefined;
  }
}
