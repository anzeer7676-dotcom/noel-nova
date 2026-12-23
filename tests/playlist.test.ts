import { describe, expect, it } from 'vitest';
import { TRACKS, wrapTrackIndex } from '../src/core/music';

describe('Christmas playlist', () => {
  it('contains both supplied local recordings', () => {
    expect(TRACKS).toHaveLength(2);
    expect(TRACKS.map((track) => track.title)).toEqual([
      'Jingle Bells',
      'We Wish You a Merry Christmas',
    ]);
    expect(TRACKS.every((track) => track.src.startsWith('./audio/'))).toBe(true);
  });

  it('wraps playlist indexes in both directions', () => {
    expect(wrapTrackIndex(-1)).toBe(1);
    expect(wrapTrackIndex(2)).toBe(0);
    expect(wrapTrackIndex(5)).toBe(1);
    expect(wrapTrackIndex(3, 0)).toBe(0);
  });
});
