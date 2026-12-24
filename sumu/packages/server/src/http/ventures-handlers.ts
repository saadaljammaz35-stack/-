import type { venturesRoutes } from '@sumu/contracts';
import type { Deps } from '../deps.ts';
import * as air from '../modules/airlines.ts';
import * as build from '../modules/construction.ts';
import type { Handlers } from './handlers.ts';

export const venturesHandlers = (deps: Deps): Pick<Handlers, keyof typeof venturesRoutes> => ({
  airlines: (_input, { actor }) => air.airlines(deps, actor),
  foundAirline: ({ body }, { actor, key }) => air.foundAirline(deps, actor, key, body),
  airline: ({ params }, { actor }) => air.airline(deps, actor, params.id),
  addPlane: ({ params, body }, { actor, key }) =>
    air.addPlane(deps, actor, key, params.airlineId, body),
  returnPlane: ({ params }, { actor, key }) =>
    air.returnPlane(deps, actor, key, params.airlineId, params.planeId),
  servicePlane: ({ params, body }, { actor, key }) =>
    air.servicePlane(deps, actor, key, params.airlineId, params.planeId, body.priceMinor),
  previewRoute: ({ params, body }, { actor }) =>
    air.previewRoute(deps, actor, params.airlineId, body),
  openRoute: ({ params, body }, { actor, key }) =>
    air.openRoute(deps, actor, key, params.airlineId, body),
  editRoute: ({ params, body }, { actor, key }) =>
    air.editRoute(deps, actor, key, params.airlineId, params.routeId, body),
  closeRoute: ({ params }, { actor, key }) =>
    air.closeRoute(deps, actor, key, params.airlineId, params.routeId),
  projects: (_input, { actor }) => build.projects(deps, actor),
  buildOptions: ({ params }, { actor }) => build.buildOptions(deps, actor, params.id),
  startProject: ({ params, body }, { actor, key }) =>
    build.startProject(deps, actor, key, params.id, body),
  project: ({ params }, { actor }) => build.projectDetails(deps, actor, params.id),
  chooseBuildPlan: ({ params, body }, { actor, key }) =>
    build.chooseBuildPlan(deps, actor, key, params.id, body),
  chooseContractor: ({ params, body }, { actor, key }) =>
    build.chooseContractor(deps, actor, key, params.id, body),
  signBuild: ({ params, body }, { actor, key }) =>
    build.signBuild(deps, actor, key, params.id, body),
  payBuildStage: ({ params, body }, { actor, key }) =>
    build.payBuildStage(deps, actor, key, params.id, body),
  setBuildAutoPay: ({ params, body }, { actor, key }) =>
    build.setBuildAutoPay(deps, actor, key, params.id, body.autoPay),
  objectDelay: ({ params, body }, { actor, key }) =>
    build.objectDelay(deps, actor, key, params.id, body),
  cancelProject: ({ params, query }, { actor, key }) =>
    build.cancelProject(deps, actor, key, params.id, query.amountMinor),
});
