// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect } from 'vitest';
import { announcementsShown } from '../src/renderer/components/announcement-queue';
import type { Announcement } from '../src/shared/ipc-types';

const say = (id: string, dismissible = true): Announcement => ({
  id,
  message: id,
  type: 'info',
  dismissible,
});

const shown = (announcements: Announcement[], ...dismissed: string[]): string[] =>
  announcementsShown(announcements, new Set(dismissed)).map((a) => a.id);

describe('announcementsShown', () => {
  it('shows one at a time, in the order of the feed', () => {
    const feed = [say('first'), say('second'), say('third')];
    expect(shown(feed)).toEqual(['first']);
    expect(shown(feed, 'first')).toEqual(['second']);
    expect(shown(feed, 'first', 'second', 'third')).toEqual([]);
  });

  it('shows the next one under one that cannot be dismissed', () => {
    const feed = [say('stays', false), say('also stays', false), say('goes'), say('waits')];
    expect(shown(feed)).toEqual(['stays', 'goes']);
    expect(shown(feed, 'goes')).toEqual(['stays', 'waits']);
    expect(shown(feed, 'goes', 'waits')).toEqual(['stays']);
  });

  it('lets one that cannot be dismissed wait for its turn', () => {
    expect(shown([say('goes'), say('stays', false)])).toEqual(['goes']);
  });
});
