// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ModEntry, ModManifest } from '../../shared/manifest-schema';
import type { InstalledMod } from '../../shared/ipc-types';

/**
 * How many mods a sync would add, change or remove.
 *
 * The profile's badge used to be written only at the end of a sync, so
 * "Synced" meant "the last sync finished", not "this profile matches the pack".
 * A pack that moved twice since left the badge green and said nothing. A launch
 * brings the profile up to its pack by now, but the badge is read long before
 * anyone presses Play, and on a pack that cannot be reached the launch goes
 * ahead on what is installed — so it is still the one place that says a
 * profile is behind.
 *
 * Counting the difference is what lets the badge answer the question it appears
 * to answer. It is deliberately the same number a sync would act on, so the
 * badge and the button never disagree.
 */
export function pendingChanges(manifestMods: ModEntry[], installed: InstalledMod[]): number {
  // Server-only entries are never installed into a player's profile, so they
  // are not something the profile can be behind on.
  const wanted = manifestMods.filter((m) => m.side === 'client' || m.side === 'both');
  const have = new Map(installed.map((m) => [m.id, m]));

  let changes = 0;
  for (const entry of wanted) {
    const current = have.get(entry.id);
    // Version, not hash: it is what a sync records, so after a successful sync
    // of this manifest the two agree exactly and the count settles at zero.
    if (!current || current.version !== entry.version) changes++;
  }

  // Mods this pack no longer ships. Only the ones the pack put there — a mod
  // the player installed by hand is theirs to keep, and a sync leaves it alone.
  const keep = new Set(wanted.map((m) => m.id));
  for (const mod of installed) {
    if (mod.fromManifest && !keep.has(mod.id)) changes++;
  }

  return changes;
}

/** How many entries of `now` are not in `before` as they are, and how many of those are gone. */
function changed<T>(now: T[], before: T[], keyOf: (entry: T) => string): number {
  const had = new Map(before.map((entry) => [keyOf(entry), JSON.stringify(entry)]));
  const has = new Set(now.map(keyOf));
  return (
    now.filter((entry) => had.get(keyOf(entry)) !== JSON.stringify(entry)).length +
    before.filter((entry) => !has.has(keyOf(entry))).length
  );
}

/**
 * The same count for what a pack ships beside its mods: resource packs, shaders and
 * config files.
 *
 * Asked of two manifests and not of the profile, because the profile does not say.
 * A player's edit of a config file is theirs and nothing to be behind on, and the
 * list of resource packs holds what Modrinth calls a build, which need not be what
 * the manifest calls it. A pack that moved in nothing but these used to leave the
 * badge on "In sync".
 */
export function changesBesideMods(manifest: ModManifest, lastSynced: ModManifest): number {
  return (
    changed(manifest.resourcePacks, lastSynced.resourcePacks, (entry) => entry.id) +
    changed(manifest.shaders, lastSynced.shaders, (entry) => entry.id) +
    changed(manifest.configFiles, lastSynced.configFiles, (entry) => entry.path)
  );
}
