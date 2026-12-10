import {getObjectiveTrajectory} from '../../../../lib/client/profile';
import type {
  Handle,
  TrajectoryRequest,
} from '../../../../lib/rebalancer-explorer-types';
import {createHandleRoute} from '../../../../lib/api-handler';
import {trajectoryRequestError} from '../../../../lib/trajectory-request';

export const POST = createHandleRoute<{
  handle?: Partial<Handle>;
  request?: Partial<TrajectoryRequest>;
}>({
  validate: body => trajectoryRequestError(body.request),
  execute: (handle, body, catToken) =>
    getObjectiveTrajectory(handle, body.request as TrajectoryRequest, catToken),
});
