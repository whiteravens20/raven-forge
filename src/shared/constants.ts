// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

// Raven Forge Launcher — application-wide constants

export const APP_NAME = 'Raven Forge Launcher';
export const APP_ID = 'com.ravenforge.launcher';

// ── Data directory names ──────────────────────────────────
export const DIR_PROFILES = 'profiles';
export const DIR_LOADERS = 'loaders';
export const DIR_JAVA = 'java';
export const DIR_CACHE = 'cache';
export const DIR_LOGS = 'logs';
export const DIR_CRASH_REPORTS = 'crash-reports';
/** Where the embedded browser keeps its own files, inside the launcher's home. */
export const DIR_BROWSER = 'browser';

/**
 * The name of the launcher's home directory under the per-user application
 * data folder. Deliberately the package name and not the product name: no
 * spaces, and the same on every platform.
 */
export const HOME_DIR_NAME = 'raven-forge-launcher';
/** What that directory was called through 0.7.1, when Electron named it. */
export const LEGACY_HOME_DIR_NAME = 'Raven Forge Launcher';
/**
 * The folder the launcher makes for its data inside a folder that holds other
 * things. Not the home's name, which is also the name Windows' installer gives
 * the program's folder: pointed at the same `D:Games`, the two used to land
 * in one folder, and that folder is emptied at every update. build/installer.nsh
 * spells the same name when it moves data out of the program's folder.
 */
export const DATA_DIR_NAME = `${HOME_DIR_NAME}-data`;

// ── File names ────────────────────────────────────────────
export const FILE_SETTINGS = 'settings.json';
export const FILE_PROFILES = 'profiles.json';
export const FILE_AUTH = 'auth.json';
/** Names the data directory when it is not the home; see `data-root.ts`. */
export const FILE_DATA_ROOT_POINTER = 'data-root.txt';

// ── Modrinth API ──────────────────────────────────────────
export const MODRINTH_API_BASE = 'https://api.modrinth.com/v2';
/** Where the files and icons Modrinth's API points at are served from. */
export const MODRINTH_CDN_HOST = 'cdn.modrinth.com';
/** A file of a project's version there: `…/data/<project>/versions/<version>/<file>`. */
export const MODRINTH_CDN_FILE = /^https:\/\/cdn\.modrinth\.com\/data\/([^/]+)\/versions\//;

/**
 * A project's page on Modrinth, from its id or its slug.
 *
 * The `/project/` form answers for either and redirects to the address for
 * whatever the project is — mod, shader, resource pack, modpack — so a caller
 * holding only an id does not have to know which.
 */
export function modrinthProjectUrl(idOrSlug: string): string {
  return `https://modrinth.com/project/${encodeURIComponent(idOrSlug)}`;
}

// ── Mod loaders ───────────────────────────────────────────
/**
 * The loaders this launcher can install, and therefore the only ones worth
 * offering as a search filter.
 *
 * Modrinth files Bukkit, Paper, Velocity and the rest of the server platforms
 * under project type `mod` too — correct for Modrinth, useless here: a launcher
 * starts a client, and none of those ever run in one.
 */
export const CLIENT_MOD_LOADERS = ['fabric', 'forge', 'neoforge', 'quilt'] as const;
export type ClientModLoader = (typeof CLIENT_MOD_LOADERS)[number];

export function isClientModLoader(value: string): value is ClientModLoader {
  return (CLIENT_MOD_LOADERS as readonly string[]).includes(value);
}

/**
 * Which loaders' mods a profile can actually run.
 *
 * Almost always just itself — a Forge mod does not load on Fabric, and saying
 * otherwise would let the launcher install a jar the game ignores at best.
 * Quilt is the one real exception: it ships a Fabric compatibility layer and
 * loads Fabric mods, which is most of what anyone installs on it, since few
 * projects publish a separate Quilt build.
 *
 * NeoForge deliberately does *not* list `forge`. The two were the same thing on
 * 1.20.1 and diverged after it, so the rule would have to be version-dependent
 * to be true — and a rule that is wrong half the time is worse than none. A
 * Forge-only mod on a NeoForge profile is reported as a mismatch the player can
 * override, which is the right answer for the 1.20.1 case and for no other.
 *
 * Vanilla returns nothing: without a loader there is nothing to load a mod.
 */
export function acceptedLoaders(modLoader: string): ClientModLoader[] {
  switch (modLoader) {
    case 'quilt':
      return ['quilt', 'fabric'];
    case 'fabric':
    case 'forge':
    case 'neoforge':
      return [modLoader];
    default:
      return [];
  }
}

// White Ravens' own addresses live in `branding.ts`, so a fork has one file to
// change. Nothing here should name whiteravens20.

// ── Minecraft APIs ────────────────────────────────────────
export const MOJANG_VERSION_MANIFEST =
  'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
export const MOJANG_RESOURCES = 'https://resources.download.minecraft.net';
/**
 * Where a library named with no repository of its own is fetched from. That is
 * the rule the version format has always had, and the one a Forge profile up to
 * 1.12.2 leans on: `net.minecraft:launchwrapper:1.12` is all it says about the
 * class the game is started through.
 */
export const MOJANG_LIBRARIES = 'https://libraries.minecraft.net';
export const MC_SERVICES_API = 'https://api.minecraftservices.com';

// ── Auth endpoints ────────────────────────────────────────
export const MS_AUTH_BASE = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
export const XBOX_AUTH_URL = 'https://user.auth.xboxlive.com/user/authenticate';
export const XSTS_AUTH_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
export const MC_AUTH_URL = `${MC_SERVICES_API}/authentication/login_with_xbox`;
export const MC_PROFILE_URL = `${MC_SERVICES_API}/minecraft/profile`;

// ── Mod loader APIs ───────────────────────────────────────
export const FABRIC_META_API = 'https://meta.fabricmc.net/v2';
export const QUILT_META_API = 'https://meta.quiltmc.org/v3';
/** Maven roots for the `forge`/`neoforge` artifacts — metadata and installers. */
export const FORGE_MAVEN_ROOT = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
export const NEOFORGE_MAVEN_ROOT = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';
/**
 * NeoForge's Minecraft 1.20.1 line, which predates the rename and still lives
 * under the `forge` artifact with Forge-style `<mc>-<build>` versions. It is the
 * only Minecraft version this artifact ever carried.
 */
export const NEOFORGE_LEGACY_MAVEN_ROOT =
  'https://maven.neoforged.net/releases/net/neoforged/forge';
/** The only place Forge publishes which build is "recommended" rather than merely newest. */
export const FORGE_PROMOTIONS_URL =
  'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';

// ── Adoptium JRE ──────────────────────────────────────────
export const ADOPTIUM_API = 'https://api.adoptium.net/v3';

// ── Launcher window ───────────────────────────────────────
// The launcher's own window, not the game's — see the block below for that.
export const DEFAULT_WINDOW_WIDTH = 1280;
export const DEFAULT_WINDOW_HEIGHT = 800;
export const MIN_WINDOW_WIDTH = 900;
export const MIN_WINDOW_HEIGHT = 600;

// ── Game window ───────────────────────────────────────────
// The bounds a profile's custom resolution may take. Named for the same reason
// as the RAM bounds: the schema and the form both police this, and a form that
// accepts a number the save then drops is worse than no form.

/**
 * The smallest window Minecraft will make. It sets that floor itself, so a
 * smaller number here is not a small window — it is a setting that does
 * nothing, which is the one outcome a preference must never have.
 */
export const MIN_GAME_WIDTH = 320;
export const MIN_GAME_HEIGHT = 240;
/**
 * Three 5K displays side by side, and nobody plays on more. Past this the
 * number is a typo rather than a resolution, and a window wider than the
 * desktop is one whose own controls cannot be reached.
 */
export const MAX_GAME_DIMENSION = 15360;

// ── RAM allocation ────────────────────────────────────────
// The bounds a profile's `-Xmx` may take. Named rather than typed out at each
// site because there are three of them — the profile schema, the form control
// and the pack installer — and a cap that disagrees with the schema is a form
// that accepts a number the save then rejects.

/** Below this the game does not start at all, whatever the machine has. */
export const MIN_RAM_MB = 512;
/**
 * 32 GB. Not a claim about what machines have — an upper bound on what is ever
 * worth handing to a Minecraft heap. Past a few gigabytes the collector's
 * pauses grow faster than the extra room helps, and a number this side of
 * absurd keeps a typo out of `-Xmx`.
 */
export const MAX_RAM_MB = 32768;
/** Half a gigabyte. Finer than this is precision nobody can feel. */
export const RAM_STEP_MB = 512;
/** What a profile that does not say gets. See `recommendedRamMb` for what a *new* one gets. */
export const DEFAULT_RAM_MB = 4096;
