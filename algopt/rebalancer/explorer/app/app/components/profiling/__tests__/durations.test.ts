import {describe, expect, it} from 'vitest';

import {atText, durationText} from '@/app/components/profiling/SolverParts';

describe('durationText', () => {
  it('rolls a rounded 60 s into the next minute', () => {
    expect(durationText(179.6)).toBe('3m 00s');
    expect(durationText(239.5)).toBe('4m 00s');
  });

  it('keeps seconds below a minute boundary', () => {
    expect(durationText(125)).toBe('2m 05s');
    expect(durationText(179.4)).toBe('2m 59s');
  });

  it('formats short durations as before', () => {
    expect(durationText(0.318)).toBe('318 ms');
    expect(durationText(24.2)).toBe('24 s');
    expect(durationText(1.14)).toBe('1.1 s');
  });
});

describe('atText', () => {
  it('uses the same minute rollover past two minutes', () => {
    expect(atText(179.6)).toBe('3m 00s');
  });
});
