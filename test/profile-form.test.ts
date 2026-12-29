// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, it, expect } from 'vitest';
import {
  draftProblems,
  hasProblem,
  javaAtFault,
  versionsOnOffer,
  type DraftProblems,
  type DraftProfile,
} from '../src/renderer/components/profile-form';
import { MAX_GAME_DIMENSION, MIN_GAME_HEIGHT, MIN_GAME_WIDTH } from '../src/shared/constants';

const draft = (changes: Partial<DraftProfile> = {}): DraftProfile => ({
  name: 'Survival',
  minecraftVersion: '1.21.4',
  modLoader: 'fabric',
  allocatedRamMb: 4096,
  ...changes,
});

describe('what a draft is not saved over', () => {
  it('is nothing about one that holds only what it has to', () => {
    const problems = draftProblems(draft());
    expect(problems).toEqual({
      windowSize: null,
      manifestUrl: false,
      serverPort: false,
      ram: false,
    });
    expect(hasProblem(problems)).toBe(false);
  });

  it.each<[string, Partial<DraftProfile>, Partial<DraftProblems>]>([
    ['a width without a height', { windowWidth: 1100 }, { windowSize: 'incomplete' }],
    ['a height without a width', { windowHeight: 700 }, { windowSize: 'incomplete' }],
    [
      'an address no sync would fetch',
      { manifestUrl: 'http://a.example/m' },
      { manifestUrl: true },
    ],
    ['a port that is none', { serverPort: 70_000 }, { serverPort: true }],
    ['an emptied memory box', { allocatedRamMb: Number.NaN }, { ram: true }],
  ])('is %s', (_what, changes, expected) => {
    const problems = draftProblems(draft(changes));
    expect(problems).toMatchObject(expected);
    expect(hasProblem(problems)).toBe(true);
  });

  it('is a window size the game cannot be given', () => {
    const size = (windowWidth: number, windowHeight: number) =>
      draftProblems(draft({ windowWidth, windowHeight })).windowSize;
    expect(size(MIN_GAME_WIDTH, MIN_GAME_HEIGHT)).toBeNull();
    expect(size(MAX_GAME_DIMENSION, MAX_GAME_DIMENSION)).toBeNull();
    expect(size(MIN_GAME_WIDTH - 1, MIN_GAME_HEIGHT)).toBe('range');
    expect(size(MIN_GAME_WIDTH, MIN_GAME_HEIGHT - 1)).toBe('range');
    expect(size(MAX_GAME_DIMENSION + 1, MIN_GAME_HEIGHT)).toBe('range');
    expect(size(MIN_GAME_WIDTH, MAX_GAME_DIMENSION + 1)).toBe('range');
    expect(size(1100.5, 700)).toBe('range');
  });
});

describe('the versions on offer', () => {
  it('always hold the one the profile is on, first when the list lacks it', () => {
    expect(versionsOnOffer(['1.21.9', '1.21.4'], '1.21.4')).toEqual(['1.21.9', '1.21.4']);
    expect(versionsOnOffer(['1.21.9'], '26w01a')).toEqual(['26w01a', '1.21.9']);
  });

  it('hold nothing for a profile on none', () => {
    expect(versionsOnOffer(['1.21.9'], '')).toEqual(['1.21.9']);
  });
});

describe('a Java the profile names', () => {
  it('is at fault when it is none, or older than the game asks for', () => {
    expect(javaAtFault({ version: null, requiredVersion: 21 })).toBe(true);
    expect(javaAtFault({ version: 17, requiredVersion: 21 })).toBe(true);
    expect(javaAtFault({ version: 21, requiredVersion: 21 })).toBe(false);
    expect(javaAtFault({ version: 25, requiredVersion: 21 })).toBe(false);
  });
});
