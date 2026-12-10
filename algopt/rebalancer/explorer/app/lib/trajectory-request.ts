import type {TrajectoryRequest} from './rebalancer-explorer-types';

// The backend's own limit.
const MAX_POINTS = 10000;

function isMoveSetIndex(value: unknown): boolean {
  return value == null || (Number.isInteger(value) && Number(value) >= 0);
}

/** What is wrong with a trajectory request body, or null when it is valid. */
export function trajectoryRequestError(
  request: Partial<TrajectoryRequest> | undefined,
): string | null {
  if (
    request == null ||
    !Number.isInteger(request.maxPoints) ||
    Number(request.maxPoints) < 2 ||
    Number(request.maxPoints) > MAX_POINTS
  ) {
    return `request.maxPoints must be an integer from 2 to ${MAX_POINTS}`;
  }
  if (
    !isMoveSetIndex(request.moveSetBegin) ||
    !isMoveSetIndex(request.moveSetEnd)
  ) {
    return 'request.moveSetBegin and request.moveSetEnd must be non-negative integers';
  }
  return null;
}
