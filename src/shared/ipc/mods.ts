// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

// Mods, shaders and resource packs — searching, installing, compatibility.
// Part of the IPC contract — see `../ipc-types.ts`.

import type { ModLoaderType } from './profiles';

export type ModSource = 'modrinth' | 'url' | 'local';

export interface InstalledMod {
  id: string;
  /**
   * The Modrinth project this is, where a pack's manifest says so. A manifest
   * names its entries as it likes, and this is the name the rest of Modrinth
   * knows the mod by — see `isProject`.
   */
  projectId?: string;
  name: string;
  version: string;
  source: ModSource;
  fileName: string;
  enabled: boolean;
  /** true = from server manifest, false = user-installed */
  fromManifest: boolean;
  /** Set by an update check, cleared by the next one. */
  updateAvailable?: ModUpdate;
  /**
   * On a resource pack: it has been through a launch that named the packs made for
   * another version. See `noteIncompatibleResourcePacks`.
   */
  launched?: boolean;
}

/**
 * A newer build of an installed mod, as the last check found it.
 *
 * Recorded in `installed.lock` rather than held in memory, so the badge
 * survives a restart and so installing quotes the id back — the player gets the
 * build they were shown, not whatever became newest since.
 *
 * `projectId` is here because the lock entry may not carry it: a jar a pack
 * carried inside itself is recognised by its hash, and this is where the
 * project it turned out to belong to is written down.
 */
export interface ModUpdate {
  versionId: string;
  versionNumber: string;
  projectId: string;
}

/** What an update check found, for the UI to summarise in one line. */
export interface ModUpdateSummary {
  /** Installed mods the check could ask about — enabled, and not a manifest's. */
  checked: number;
  /** How many of those have a newer build for this profile. */
  updates: number;
  /** Files Modrinth has never seen: a private build, or a jar compiled locally. */
  unknown: number;
  /**
   * Files Modrinth knows, of a project with no build for this profile's
   * Minecraft version and loader — a mod kept through a version change, or one
   * added from a file made for another version.
   */
  noBuild: number;
}

/**
 * The outcome of installing updates. One mod failing does not stop the others,
 * so both halves are reported.
 */
export interface ModUpdateResult {
  updated: string[];
  failed: Array<{ name: string; error: string }>;
}

export interface ModSearchResult {
  id: string;
  slug: string;
  name: string;
  description: string;
  author: string;
  iconUrl?: string;
  downloads: number;
  versions: string[];
  categories: string[];
}

/**
 * What an installed mod, shader or resource pack is, as Modrinth describes it.
 *
 * Looked up for the installed lists, which otherwise know a name, a version and
 * a file — nothing that says what the thing does or where it came from.
 */
export interface ProjectDetails {
  slug: string;
  description: string;
  iconUrl?: string;
}

/** The two kinds of pack the Looks page keeps, named after their folders. */
export type ContentKind = 'shaders' | 'resourcepacks';

/** What Modrinth calls a project type. Shaders and resource packs are not mods. */
export type ContentProjectType = 'mod' | 'shader' | 'resourcepack' | 'modpack';

/**
 * One page of search results, and how many there are in all.
 *
 * The total is what makes a second page askable: a bare list of twenty cannot
 * say whether there were twenty matches or two thousand, and the search used to
 * show the first twenty of either with nothing to tell them apart.
 */
export interface ModSearchPage {
  hits: ModSearchResult[];
  total: number;
}

/**
 * Search facets for one project type. `groups` mirrors Modrinth's own headers —
 * `resolutions` / `features` / `categories` for resource packs, and
 * `features` / `categories` / `performance impact` for shaders — because those
 * are separate questions and a single flat list cannot express a combination.
 */
export interface FacetGroups {
  loaders: string[];
  groups: Array<{ header: string; names: string[] }>;
  /**
   * Minecraft releases as Modrinth spells them, newest first. Taken from
   * Modrinth rather than Mojang: these are the exact strings the `versions:`
   * facet matches, so the dropdown cannot offer a version that finds nothing.
   */
  gameVersions: string[];
}

/** One shader loader on offer, already confirmed to have a build for the profile. */
export interface ShaderLoaderOption {
  /** Modrinth project id. */
  id: string;
  name: string;
  /** Newest build for this profile's Minecraft version and mod loader. */
  version: string;
  /** What comes with it — Iris needs Sodium, Oculus needs Embeddium. */
  dependencies: string[];
  /** Preselected in the picker. */
  recommended: boolean;
}

/**
 * Whether the profile can load a shader pack, and what it could be offered.
 *
 * A shader pack with no loader behind it is a zip in a folder nothing reads, so
 * this is asked *before* nagging: the install looks identical either way.
 */
export type ShaderLoaderState =
  | { status: 'already-installed' }
  | { status: 'choose'; options: ShaderLoaderOption[] }
  /** Candidates exist but none publishes anything for this Minecraft version. */
  | { status: 'no-build'; mcVersion: string; modLoader: ModLoaderType }
  /** A vanilla profile cannot run shaders at all — they need a mod. */
  | { status: 'unsupported' };

export type ShaderLoaderResult =
  | { status: 'installed'; name: string; dependencies: string[] }
  | { status: 'no-build'; mcVersion: string; modLoader: ModLoaderType }
  | { status: 'failed'; error: string };

/**
 * One pack in the White Ravens catalogue, as the picker needs it.
 *
 * `manifestUrl` is the whole point — a profile created from this follows that
 * URL and keeps updating, rather than being a snapshot. Entries without one are
 * dropped before they reach here.
 */
export interface CataloguePack {
  slug: string;
  name: string;
  version: string;
  /** One language, already flattened — what a catalogue without a map carries. */
  summary: string;
  /**
   * The summary in every language the pack published it in, when it published
   * more than one. Absent from older catalogues, which is why `summary` stays.
   */
  summaryI18n?: Record<string, string>;
  minecraftVersion: string;
  modLoader: string;
  /** What the pack asks for, when it asks for something a machine could give. */
  recommendedRamMb?: number;
  modCount: number;
  totalDownloadBytes: number;
  manifestUrl: string;
}

/**
 * One reason a download would not fit the profile it is aimed at.
 *
 * None of these block an install on their own. Modrinth's metadata is a
 * publisher's claim, not a fact — plenty of mods run on a Minecraft version they
 * never got round to listing — so the launcher's job is to say what it knows and
 * let the player decide. The one genuine dead end is `no-build`, where there is
 * no file to install at all.
 */
export type CompatibilityIssue =
  /** Builds exist for this Minecraft version, but not for the profile's loader. */
  | { kind: 'wrong-loader'; supported: string[] }
  /** Builds exist for the profile's loader, but not for its Minecraft version. */
  | { kind: 'wrong-version'; supported: string[] }
  /** The project publishes nothing this profile could use, on any pairing. */
  | { kind: 'no-build' }
  /** A vanilla profile has no loader, so a mod would never be read. */
  | { kind: 'needs-loader' }
  /** The build declares itself incompatible with something already installed. */
  | { kind: 'conflicts-with'; names: string[] }
  /** A required dependency exists but publishes nothing for this profile. */
  | { kind: 'dependency-no-build'; names: string[] };

/**
 * What installing something into a profile would actually do, worked out before
 * anything is downloaded.
 *
 * `versionId` is the build the check settled on, and installing quotes it back
 * so the player gets the file the warning was about rather than whatever is
 * newest by the time they click through. Its absence means nothing is
 * installable.
 */
export interface InstallPlan {
  name: string;
  versionId?: string;
  versionName?: string;
  /** The required dependencies that are missing and would be installed alongside, by name. */
  dependencies: string[];
  issues: CompatibilityIssue[];
}

/**
 * The outcome of installing a mod: whatever had to come with it.
 *
 * Required dependencies are installed without being asked for, and a launcher
 * that silently adds files to a profile is a launcher nobody can debug — so
 * the names come back to be shown.
 */
export interface ModInstallResult {
  dependencies: string[];
}

/**
 * A mod added from a file on this computer.
 *
 * The page did not choose the file, so it is told what it turned out to be:
 * the mod's own name where Modrinth knows the file, and the file's otherwise.
 */
export interface ModAddition {
  name: string;
  /** What had to come with it, as for a mod picked out of the search. */
  dependencies: string[];
}

export interface ModSearchFilters {
  query: string;
  /** Defaults to `mod`. Shaders and resource packs live in the same search index. */
  projectType?: ContentProjectType;
  loader?: ModLoaderType;
  gameVersion?: string;
  /**
   * Modrinth `categories` facets, ANDed together. This one field carries both
   * genuine categories (`realistic`, `32x`) and loaders (`iris`, `optifine`,
   * `canvas`) because Modrinth files loaders under the same facet key.
   */
  categories?: string[];
  offset?: number;
  limit?: number;
}
