// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Every address this launcher ships pointing at White Ravens, in one file.
 *
 * A fork changes these four lines and inherits none of our infrastructure —
 * that is the whole reason they are not scattered through `constants.ts`,
 * `defaults.ts` and the pack catalogue. Nothing else in the codebase should
 * hardcode a whiteravens20 URL.
 *
 * The two feed addresses are *defaults*: they seed a fresh install and can be
 * replaced under Settings → News. `WHITE_RAVENS_PACKS_URL` is deliberately not
 * a default but a constant — see its own note.
 */

import type { Locale, TrustedKey } from './ipc/settings';

/** Where the published feeds and pack manifests live. */
const PACKS_SITE = 'https://whiteravens20.github.io/raven-packs';

/** Seeds `newsFeedUrl`. Replaceable in Settings; clearing the field turns news off. */
export const DEFAULT_NEWS_FEED_URL = `${PACKS_SITE}/raven-forge/news.json`;

/** Seeds `announcementFeedUrl`, on the same terms. */
export const DEFAULT_ANNOUNCEMENT_FEED_URL = `${PACKS_SITE}/raven-forge/announcements.json`;

/**
 * The catalogue behind "play on the White Ravens servers".
 *
 * Compiled in rather than configurable, unlike the feeds above. Its entries
 * become manifest URLs the launcher creates profiles from, so a settable
 * address would turn a screen badged White Ravens into a way to serve somebody
 * arbitrary manifests. The manifest-URL and `.mrpack` routes exist for anything
 * else, and there it is plainly the player's own address.
 */
export const WHITE_RAVENS_PACKS_URL = `${PACKS_SITE}/packs.json`;

/**
 * Whether a manifest URL is one the publisher serves and signs.
 *
 * First-party manifests live under the packs site above and arrive signed with
 * the built-in key, so they are held to that signature no matter what the player
 * has configured — see `assertManifestTrusted`. A manifest anywhere else is the
 * player's own address and keeps the opt-in policy. Matching on origin + path
 * rather than a flag stored on the profile means a first-party URL pasted by
 * hand is treated exactly like one the catalogue offered, and a look-alike host
 * cannot inherit the trust by naming itself similarly.
 */
export function isFirstPartyManifestUrl(url: string): boolean {
  try {
    const target = new URL(url);
    const base = new URL(PACKS_SITE);
    return (
      target.origin === base.origin &&
      (target.pathname === base.pathname || target.pathname.startsWith(`${base.pathname}/`))
    );
  } catch {
    return false;
  }
}

/**
 * The key White Ravens signs its manifests with, compiled in: Ed25519 here, and
 * the post-quantum ML-DSA-65 (FIPS 204) in the constant after it. A White
 * Ravens manifest has to verify against both, so it stays genuine as long as
 * either algorithm holds.
 *
 * Shipped rather than downloaded, and that is the whole point: a key fetched
 * alongside the manifest it vouches for proves nothing, because whoever can
 * rewrite the manifest can rewrite the key next to it. Compiled in, it is as
 * trustworthy as the catalogue URL above — both arrive with the launcher, over
 * the same signed installer, from the same publisher.
 *
 * It verifies; it does not enforce. A player with no keys of their own can
 * still install anybody's manifest — see `assertManifestTrusted`.
 */
export const WHITE_RAVENS_PUBLIC_KEY = 'A55ktXXThPwZxtgY7K2jKpbieRokB/LSU68bFdXzriM=';

/** The other half of it: 1952 bytes in base64. */
export const WHITE_RAVENS_ML_DSA_65_KEY =
  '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';

/**
 * What manifests were signed with before 0.11, and what `signature` still is on
 * a White Ravens pack, for the launchers that know nothing else. It vouches for
 * nothing here any more, not even for a player who once added it by hand.
 */
const RETIRED_PUBLIC_KEY = 'N/xfUD4XtQ8KMV2weZ8hglLoaYkqTdlFpTngu3p/nA8=';

/**
 * The publisher's own key as a key-ring entry, always present.
 *
 * Without it the launcher's first-party packs read "no trusted keys" on a fresh
 * install, which is the state nearly every player is in — a signature scheme
 * that verifies nothing until the player pastes a key by hand is a scheme that
 * verifies nothing.
 *
 * Lives here rather than beside the verifier because Settings has to show it.
 * A key that silently decides which packs read "Verified", while the screen
 * listing trusted keys shows an empty list, is indistinguishable from a badge
 * the launcher made up.
 *
 * `addedAt` is the epoch because it was never added; the UI labels it built-in
 * instead of printing a date.
 */
export const BUILT_IN_KEYS: TrustedKey[] = [
  {
    name: 'White Ravens',
    publicKey: WHITE_RAVENS_PUBLIC_KEY,
    addedAt: '1970-01-01T00:00:00.000Z',
  },
];

/**
 * Everything the launcher will check a signature against: the player's keys
 * plus the publisher's, without listing a key they added twice.
 *
 * Shared by the verifier and by Settings on purpose — the list the player is
 * shown has to be the list the signature is actually checked against, or the
 * screen is decoration.
 */
export function trustedKeyRing(userKeys: TrustedKey[]): TrustedKey[] {
  return [...BUILT_IN_KEYS, ...userKeys.filter((k) => !isBuiltInKey(k.publicKey))];
}

/** Whether this key came with the launcher, and so cannot be removed. */
export function isBuiltInKey(publicKey: string): boolean {
  return BUILT_IN_KEYS.some((k) => k.publicKey === publicKey);
}

/** Whether White Ravens signed with this key once and does not any more. */
export function isRetiredKey(publicKey: string): boolean {
  return publicKey === RETIRED_PUBLIC_KEY;
}

/** The launcher's own source repository — About, and the bug-report links. */
export const REPO_URL = 'https://github.com/whiteravens20/raven-forge';

/** Where a build that cannot update itself is fetched from by hand. */
export const RELEASES_URL = `${REPO_URL}/releases/latest`;

/** The notes of one release: what an update brings, for whoever asks before taking it. */
export function releaseNotesUrl(version: string): string {
  return `${REPO_URL}/releases/tag/v${encodeURIComponent(version)}`;
}

/** The organisation behind it, for anyone who would rather not open a GitHub account. */
export const ORG_URL = 'https://whiteravens.net';

/**
 * Who wrote the launcher and where its original source lives: the attribution
 * the term in NOTICE asks every copy, and every work based on this one, to keep.
 *
 * The one pair in this file a fork leaves alone. `REPO_URL` above becomes the
 * fork's own repository; these two go on naming the original, which is all the
 * term is for. A fork may put "Based on" in front of the first.
 */
export const ATTRIBUTION = 'Raven Forge by White Ravens';
export const ORIGINAL_SOURCE_URL = 'https://github.com/whiteravens20/raven-forge';

/**
 * The published privacy policy, one file per UI language.
 *
 * Two files rather than one because the launcher opens in Polish, and a policy
 * a Polish player cannot read has not informed anyone of anything.
 *
 * A `Record<Locale, …>` rather than a ternary on purpose: adding a language to
 * `Locale` without publishing its policy then fails to compile, instead of
 * quietly handing that language the English file. The messages are kept in
 * step the same way — see `MESSAGES` in `renderer/i18n`.
 */
const PRIVACY_POLICY_FILES: Record<Locale, string> = {
  pl: 'PRIVACY.pl.md',
  en: 'PRIVACY.md',
};

/**
 * The full policy, in the language the launcher is currently speaking.
 *
 * The in-app privacy page answers the same question for the install actually
 * running; this is the whole text, for whoever wants all of it.
 */
export function privacyPolicyUrl(locale: Locale): string {
  return `${REPO_URL}/blob/main/docs/${PRIVACY_POLICY_FILES[locale]}`;
}

/**
 * The crash-report issue form, pre-selected.
 *
 * `template=` names the file under `.github/ISSUE_TEMPLATE/`; without it GitHub
 * shows the chooser, which is one more screen between a player who has just
 * crashed and a filed report. Nothing is pre-filled from the report itself —
 * the body is a file on their disk that they read first and attach knowingly.
 */
export const NEW_CRASH_ISSUE_URL = `${REPO_URL}/issues/new?template=crash_report.md&labels=bug,crash`;
