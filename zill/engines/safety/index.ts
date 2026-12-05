/**
 * ZILL Safety Engine.
 *
 * Decides which edges may be used BEFORE any shade optimisation runs, and
 * re-validates every recommended route afterwards (defence in depth). Shade
 * preference can never override a closure or an access constraint.
 *
 * Rules:
 *  1. CLOSED edges (source data or an active restriction) are always excluded.
 *  2. RESTRICTED edges are excluded for general routing.
 *  3. UNVERIFIED status is allowed but reported.
 *  4. Wheelchair routing excludes steps, wheelchair=no and known steep slopes;
 *     unknown wheelchair status is allowed but reported as UNVERIFIED — never
 *     as "accessible".
 *  5. No regulatory data exists in V1: every route is flagged as regulatory-unverified
 *     (real data) or simulated (demo data).
 */
import type { GraphEdge, RouteRestriction } from '@/types/domain';
import { ROUTING } from '@/lib/constants/engine';

export interface AccessNeeds {
  wheelchair: boolean;
  avoidSteps: boolean;
  avoidSteepSlopes: boolean;
}

export type ExclusionReason = 'SOURCE_CLOSED' | 'SOURCE_RESTRICTED' | 'RESTRICTION_CLOSED' | 'RESTRICTION_RESTRICTED' | 'STEPS' | 'WHEELCHAIR_NO' | 'STEEP_SLOPE';

export interface EdgePolicy {
  isAllowed(edgeId: string): boolean;
  exclusionReasons(edgeId: string): ExclusionReason[];
  unverifiedRestriction(edgeId: string): boolean;
  excludedEdgeIds: string[];
  activeRestrictions: RouteRestriction[];
}

export function isRestrictionActive(r: RouteRestriction, departure: Date, horizonSeconds: number = ROUTING.closureHorizonSeconds): boolean {
  const start = departure.getTime();
  const end = start + horizonSeconds * 1000;
  const from = r.validFromIso ? Date.parse(r.validFromIso) : -Infinity;
  const to = r.validToIso ? Date.parse(r.validToIso) : Infinity;
  // Conservative: active if the restriction window overlaps any part of the trip horizon.
  return from <= end && to >= start;
}

export function buildEdgePolicy(edges: Iterable<GraphEdge>, restrictions: RouteRestriction[], departure: Date, needs: AccessNeeds): EdgePolicy {
  const reasons = new Map<string, ExclusionReason[]>();
  const unverified = new Set<string>();
  const add = (id: string, r: ExclusionReason) => {
    const l = reasons.get(id);
    if (l) {
      if (!l.includes(r)) l.push(r);
    } else reasons.set(id, [r]);
  };
  const active = restrictions.filter((r) => isRestrictionActive(r, departure));
  for (const r of active) {
    for (const id of r.edgeIds) {
      if (r.status === 'CLOSED') add(id, 'RESTRICTION_CLOSED');
      else if (r.status === 'RESTRICTED') add(id, 'RESTRICTION_RESTRICTED');
      else if (r.status === 'UNVERIFIED') unverified.add(id);
    }
  }
  for (const e of edges) {
    if (e.accessStatus === 'CLOSED') add(e.id, 'SOURCE_CLOSED');
    if (e.accessStatus === 'RESTRICTED') add(e.id, 'SOURCE_RESTRICTED');
    if ((needs.avoidSteps || needs.wheelchair) && e.isSteps) add(e.id, 'STEPS');
    if (needs.wheelchair && e.wheelchairStatus === 'NO') add(e.id, 'WHEELCHAIR_NO');
    if ((needs.avoidSteepSlopes || needs.wheelchair) && e.slopePercent !== null && Math.abs(e.slopePercent) > ROUTING.steepSlopePercent) add(e.id, 'STEEP_SLOPE');
  }
  return {
    isAllowed: (id) => !reasons.has(id),
    exclusionReasons: (id) => reasons.get(id) ?? [],
    unverifiedRestriction: (id) => unverified.has(id),
    excludedEdgeIds: [...reasons.keys()].sort(),
    activeRestrictions: active,
  };
}

export interface RouteValidation {
  valid: boolean;
  violations: { edgeId: string; reasons: ExclusionReason[] }[];
  warnings: string[];
}

/** Re-validate a finished route against the policy (parent edge ids). */
export function validateRoute(parentEdgeIds: string[], edgesById: Map<string, GraphEdge>, policy: EdgePolicy, needs: AccessNeeds, mode: 'real' | 'demo'): RouteValidation {
  const violations: RouteValidation['violations'] = [];
  const warnings = new Set<string>();
  for (const id of parentEdgeIds) {
    if (!policy.isAllowed(id)) violations.push({ edgeId: id, reasons: policy.exclusionReasons(id) });
    if (policy.unverifiedRestriction(id)) warnings.add('RESTRICTION_UNVERIFIED_ON_ROUTE');
    const e = edgesById.get(id);
    if (!e) continue;
    if (needs.wheelchair && e.wheelchairStatus === 'UNKNOWN') warnings.add('WHEELCHAIR_UNVERIFIED');
    if (needs.wheelchair && e.wheelchairStatus === 'LIMITED') warnings.add('WHEELCHAIR_LIMITED');
    if (e.accessStatus === 'UNVERIFIED') warnings.add('ACCESS_UNVERIFIED');
  }
  warnings.add(mode === 'real' ? 'REGULATORY_UNVERIFIED' : 'SIMULATION_ONLY');
  warnings.add('OFFICIAL_INSTRUCTIONS_PREVAIL');
  return { valid: violations.length === 0, violations, warnings: [...warnings] };
}
