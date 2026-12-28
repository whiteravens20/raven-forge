// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readZipEntry } from '../util/zip-read';

/**
 * Which resource packs the game takes to be made for another version of itself.
 *
 * The game counts the changes to what a resource pack may hold, and calls the
 * count a format. A version takes one, and a pack says in its `pack.mcmeta` which
 * ones it is for. A pack that does not name the version's is not refused: the game
 * asks once, and remembers the answer in `options.txt`. Without that answer it
 * takes the pack off the list at every start and says so in its log alone, so a
 * pack the launcher had installed, listed and put in order changed nothing.
 *
 * Which packs those are has to be known exactly. One that fits and is named among
 * those that do not is left out as well, at the start that finds it there.
 */

/** A format: 46, or since 1.21.9 a number and one behind it, 69.0. */
type Format = readonly [major: number, minor: number];
type Range = readonly [from: Format, to: Format];

/** The format since which a pack states a range as `supported_formats`: 1.20.2. */
const RANGES_SINCE = 18;
/** The format since which it states one as `min_format` and `max_format`: 1.21.9. */
const MINORS_SINCE = 65;
/** The lowest number a pack for several versions may have as its own. */
const FIRST_IN_A_RANGE = 15;

const ANY_MINOR = Number.MAX_SAFE_INTEGER;

const isNumber = (value: unknown): value is number => typeof value === 'number';

const isBefore = (a: Format, b: Format): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

/** `46`, `[69]` or `[69, 0]`; `minor` is what a number by itself stands for. */
function formatOf(value: unknown, minor: number): Format | null {
  if (isNumber(value)) return [value, minor];
  if (!Array.isArray(value) || !isNumber(value[0])) return null;
  return [value[0], isNumber(value[1]) ? value[1] : minor];
}

async function readJson(archive: string, name: string): Promise<unknown> {
  const raw = await readZipEntry(archive, name);
  // Some editors put a mark at the front that is no part of JSON.
  return raw ? JSON.parse(raw.toString('utf-8').replace(/^\uFEFF/, '')) : null;
}

/**
 * The format a version of the game takes, out of its own jar. Null for one from
 * before 1.14, which does not say.
 */
export async function resourceFormatOf(clientJar: string): Promise<Format | null> {
  const version = (await readJson(clientJar, 'version.json')) as { pack_version?: unknown } | null;
  const declared = version?.pack_version;
  if (isNumber(declared)) return [declared, 0];
  if (typeof declared !== 'object' || declared === null) return null;
  const { resource, resource_major, resource_minor } = declared as Record<string, unknown>;
  if (isNumber(resource_major))
    return [resource_major, isNumber(resource_minor) ? resource_minor : 0];
  return isNumber(resource) ? [resource, 0] : null;
}

/** `supported_formats`: two numbers, one, or an object with both ends. Null where the game reads none. */
function supportedOf(value: unknown): readonly [from: number, to: number] | null {
  const ends = isNumber(value)
    ? [value, value]
    : Array.isArray(value)
      ? value
      : [
          (value as { min_inclusive?: unknown } | null)?.min_inclusive,
          (value as { max_inclusive?: unknown } | null)?.max_inclusive,
        ];
  const [from, to] = ends as unknown[];
  return ends.length === 2 && isNumber(from) && isNumber(to) && from <= to ? [from, to] : null;
}

/**
 * The formats a pack says it is for, as a game from before 1.21.9 reads them: the
 * pack's own number, and since 1.20.2 the range around it. A range that leaves the
 * number out is not read. The game says so in its log and goes by the number.
 */
function rangeForOlderGames(pack: Record<string, unknown>, game: Format): Range | null {
  const own = pack.pack_format;
  if (!isNumber(own)) return null;
  const supported = game[0] >= RANGES_SINCE ? supportedOf(pack.supported_formats) : null;
  const [from, to] =
    supported && supported[0] <= own && own <= supported[1] ? supported : [own, own];
  return [
    [from, 0],
    [to, ANY_MINOR],
  ];
}

/**
 * The same as 1.21.9 and later read it, checked in the clients of 1.21.9 and 26.4.1.
 *
 * Those hold what a pack says against itself, and one that contradicts itself counts
 * as made for no version at all. Null for such a one, and for one that names no
 * format of theirs: the older fields go up to 64 and no further.
 */
function rangeForNewerGames(pack: Record<string, unknown>): Range | null {
  const from = formatOf(pack.min_format, 0);
  const to = formatOf(pack.max_format, ANY_MINOR);
  if (!from || !to || isBefore(to, from)) return null;

  const own = pack.pack_format;
  const ownFits = isNumber(own) && own >= FIRST_IN_A_RANGE && from[0] <= own && own <= to[0];
  if (from[0] >= MINORS_SINCE) {
    // For these games alone, so the field the older ones read has no place in it.
    const says = own === undefined || ownFits;
    return says && pack.supported_formats === undefined ? [from, to] : null;
  }
  // For older games as well, so it has to tell them the same.
  const supported = supportedOf(pack.supported_formats);
  const agrees =
    supported !== null &&
    supported[0] === from[0] &&
    (supported[1] === to[0] || supported[1] === MINORS_SINCE - 1);
  return agrees && ownFits ? [from, to] : null;
}

/**
 * Whether the game would call this pack one for another version. False as well
 * where it finds no description of a pack at all, which it then does not list.
 */
export async function isForAnotherVersion(packFile: string, game: Format): Promise<boolean> {
  const meta = (await readJson(packFile, 'pack.mcmeta')) as { pack?: unknown } | null;
  if (typeof meta?.pack !== 'object' || meta.pack === null) return false;
  const pack = meta.pack as Record<string, unknown>;
  const newer = game[0] >= MINORS_SINCE;
  const range = newer ? rangeForNewerGames(pack) : rangeForOlderGames(pack, game);
  return range ? isBefore(game, range[0]) || isBefore(range[1], game) : newer;
}
