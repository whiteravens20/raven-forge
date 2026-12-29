// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { MAX_GAME_DIMENSION, MIN_GAME_HEIGHT, MIN_GAME_WIDTH } from '@shared/constants';
import { isAllocatableRam, isManifestUrl, isServerPort } from '@shared/profile-draft';
import type { JavaProbe, Profile } from '@shared/ipc-types';

/** The part of a profile the form edits, before it is saved. */
export type DraftProfile = Omit<Profile, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * What a new profile is on until Mojang's list has been read — and for good
 * when it cannot be. With the list in hand the form moves it to the newest
 * release; a constant alone meant every new profile started two years back.
 */
export const FALLBACK_MINECRAFT_VERSION = '1.21.4';

export type WindowSizeProblem = 'incomplete' | 'range' | null;

/**
 * What is wrong with the window size, if anything.
 *
 * The pair is the unit. `customResolution` in the launcher applies a size only
 * when both halves are there and both are usable, because Mojang's own
 * argument rule gates them together — so an editor that accepted a lone width
 * would be storing a number the game is never given, with nothing on screen
 * saying so.
 */
function windowSizeProblem(draft: DraftProfile): WindowSizeProblem {
  const { windowWidth: width, windowHeight: height } = draft;
  if (width === undefined && height === undefined) return null;
  if (width === undefined || height === undefined) return 'incomplete';
  if (!Number.isInteger(width) || !Number.isInteger(height)) return 'range';
  if (width < MIN_GAME_WIDTH || height < MIN_GAME_HEIGHT) return 'range';
  if (width > MAX_GAME_DIMENSION || height > MAX_GAME_DIMENSION) return 'range';
  return null;
}

export interface DraftProblems {
  windowSize: WindowSizeProblem;
  manifestUrl: boolean;
  serverPort: boolean;
  ram: boolean;
}

/**
 * What the main process refuses a profile over, field by field. Said beside the
 * field, and Save waits for it, rather than found out from a refusal.
 */
export function draftProblems(draft: DraftProfile): DraftProblems {
  return {
    windowSize: windowSizeProblem(draft),
    manifestUrl: draft.manifestUrl !== undefined && !isManifestUrl(draft.manifestUrl),
    serverPort: draft.serverPort !== undefined && !isServerPort(draft.serverPort),
    ram: !isAllocatableRam(draft.allocatedRamMb),
  };
}

export function hasProblem(problems: DraftProblems): boolean {
  return (
    problems.windowSize !== null || problems.manifestUrl || problems.serverPort || problems.ram
  );
}

/**
 * The versions to choose from, with the one the profile is on always among them,
 * even when the list being shown does not contain it — during the refetch that
 * the snapshot toggle triggers, and for good in the case of a version Mojang has
 * stopped publishing. A <select> whose value is not an option displays the first
 * one instead, which is a screen that quietly disagrees with the profile.
 */
export function versionsOnOffer(listed: string[], current: string): string[] {
  return current && !listed.includes(current) ? [current, ...listed] : listed;
}

/** Whether the runtime a profile names is one its version of the game cannot start on. */
export function javaAtFault({ version, requiredVersion }: JavaProbe): boolean {
  return version === null || version < requiredVersion;
}
