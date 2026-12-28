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

/** The format since which a pack states a range as `supported_formats`: 1.20.2. */
const RANGES_SINCE = 18;
/** The format since which it states one as `min_format` and `max_format`: 1.21.9. */
const MINORS_SINCE = 65;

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

/** The formats a pack says it is for, as a game that takes `game` reads them. */
function rangeOf(pack: Record<string, unknown>, game: Format): [from: Format, to: Format] | null {
  if (game[0] >= MINORS_SINCE) {
    const from = formatOf(pack.min_format, 0);
    const to = formatOf(pack.max_format, ANY_MINOR);
    if (from && to) return [from, to];
  }
  const supported = pack.supported_formats;
  if (game[0] >= RANGES_SINCE && supported !== undefined) {
    const { min_inclusive, max_inclusive } = (
      Array.isArray(supported)
        ? { min_inclusive: supported[0], max_inclusive: supported[1] }
        : isNumber(supported)
          ? { min_inclusive: supported, max_inclusive: supported }
          : (supported ?? {})
    ) as Record<string, unknown>;
    if (isNumber(min_inclusive) && isNumber(max_inclusive)) {
      return [
        [min_inclusive, 0],
        [max_inclusive, ANY_MINOR],
      ];
    }
  }
  if (!isNumber(pack.pack_format)) return null;
  return [
    [pack.pack_format, 0],
    [pack.pack_format, ANY_MINOR],
  ];
}

/**
 * Whether the game would call this pack one for another version. False as well
 * where the pack does not say what it is for, which is the game's to deal with.
 */
export async function isForAnotherVersion(packFile: string, game: Format): Promise<boolean> {
  const meta = (await readJson(packFile, 'pack.mcmeta')) as { pack?: unknown } | null;
  if (typeof meta?.pack !== 'object' || meta.pack === null) return false;
  const range = rangeOf(meta.pack as Record<string, unknown>, game);
  return range !== null && (isBefore(game, range[0]) || isBefore(range[1], game));
}
