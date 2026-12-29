// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Announcement } from '@shared/ipc-types';

/**
 * The announcements the home page shows right now.
 *
 * One banner at a time, in feed order — the publisher decides what is most
 * urgent, and a stack of them pushes the launch button off the fold. Dismiss
 * it and the next one takes its place.
 *
 * One that cannot be dismissed never leaves the head of that queue, and so
 * used to hide everything behind it for as long as it stayed in the feed. It
 * keeps its place, and the first one that can be dismissed is shown under it.
 */
export function announcementsShown(
  announcements: Announcement[],
  dismissedIds: ReadonlySet<string>,
): Announcement[] {
  const waiting = announcements.filter((a) => !dismissedIds.has(a.id));
  return waiting[0] && !waiting[0].dismissible
    ? [waiting[0], ...waiting.filter((a) => a.dismissible).slice(0, 1)]
    : waiting.slice(0, 1);
}
