// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { MODRINTH_CDN_FILE } from '../../shared/constants';
import type { ModManifest } from '../../shared/manifest-schema';

/** As much of an entry as it takes to tell it from the others. */
interface Entry {
  id: string;
  projectId?: string;
  url?: string;
  fileName?: string;
  version?: string;
  sha512?: string;
  sha256?: string;
  sha1?: string;
}

/**
 * The Modrinth project an entry is a file of, when it says so or when its address
 * does.
 */
export function projectOf(entry: Entry): string | undefined {
  return entry.projectId ?? MODRINTH_CDN_FILE.exec(entry.url ?? '')?.[1];
}

/**
 * The same entries, each under an id that is its own.
 *
 * Everything after this tells the files of a pack apart by their ids. A pack can
 * hold several files of one project — five of the hundred most downloaded ones on
 * Modrinth do — and a `.mrpack` gives its files no ids, so they all got the
 * project's. Switching the second of them off then switched off the first, and
 * the sync after that deleted a jar the pack needs.
 *
 * The first keeps the id it came with, which is how a profile made before this
 * still finds its own. The others get a piece of their hash after it and say
 * beside it which project they are of. One that is there twice over is one file.
 */
function withIdsOfTheirOwn<T extends Entry>(entries: T[]): T[] {
  const taken = new Set<string>();
  return entries.flatMap((entry) => {
    let { id } = entry;
    if (taken.has(id)) {
      const mark = entry.sha512 ?? entry.sha256 ?? entry.sha1 ?? entry.fileName ?? entry.url;
      id = `${entry.id}-${(mark ?? entry.version ?? '').slice(0, 12)}`;
      if (taken.has(id)) return [];
    }
    taken.add(id);
    return [id === entry.id ? entry : { ...entry, id, projectId: projectOf(entry) }];
  });
}

/** A manifest whose lists can be told apart by id alone. See {@link withIdsOfTheirOwn}. */
export function withDistinctEntries(manifest: ModManifest): ModManifest {
  return {
    ...manifest,
    mods: withIdsOfTheirOwn(manifest.mods),
    resourcePacks: withIdsOfTheirOwn(manifest.resourcePacks),
    shaders: withIdsOfTheirOwn(manifest.shaders),
  };
}
