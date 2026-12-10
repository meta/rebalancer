import {describe, expect, it} from 'vitest';

import {trajectoryRequestError} from '@/lib/trajectory-request';

describe('trajectoryRequestError', () => {
  it('accepts a range with a point count the backend allows', () => {
    expect(
      trajectoryRequestError({moveSetBegin: 3, moveSetEnd: 9, maxPoints: 40}),
    ).toBeNull();
    expect(trajectoryRequestError({maxPoints: 10000})).toBeNull();
  });

  it('rejects a missing request or an out-of-range point count', () => {
    const message = 'request.maxPoints must be an integer from 2 to 10000';
    expect(trajectoryRequestError(undefined)).toBe(message);
    expect(trajectoryRequestError({maxPoints: 1})).toBe(message);
    expect(trajectoryRequestError({maxPoints: 10001})).toBe(message);
    expect(trajectoryRequestError({maxPoints: 2.5})).toBe(message);
  });

  it('rejects negative or fractional move set bounds', () => {
    const message =
      'request.moveSetBegin and request.moveSetEnd must be non-negative integers';
    expect(trajectoryRequestError({moveSetBegin: -1, maxPoints: 2})).toBe(
      message,
    );
    expect(trajectoryRequestError({moveSetEnd: 1.5, maxPoints: 2})).toBe(
      message,
    );
  });
});
