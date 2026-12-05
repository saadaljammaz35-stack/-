/**
 * ZILL domain model.
 *
 * Unit conventions are part of every field name: *Meters, *Seconds, *Degrees,
 * *MetersPerSecond, *Iso (ISO-8601 UTC instant), *Pct (0–100), *Ratio (0–1).
 * Geographic coordinates are always [longitude, latitude] (GeoJSON order, WGS84).
 */

export type LngLat = [number, number];

/** Provenance class attached to every value that is not a pure constant. */
export type DataQualityClass =
  | 'MEASURED' // field measurement with documentation
  | 'SOURCE_REPORTED' // published in the data source (e.g. OSM `height=*`)
  | 'ESTIMATED' // derived with a declared assumption (e.g. levels × 3 m)
  | 'SIMULATED' // synthetic research-demo data
  | 'UNKNOWN';

export type DatasetMode = 'real' | 'demo';

export type GeoPolygon = { type: 'Polygon'; coordinates: LngLat[][] };
export type GeoMultiPolygon = { type: 'MultiPolygon'; coordinates: LngLat[][][] };
export type GeoFootprint = GeoPolygon | GeoMultiPolygon;

export interface Building {
  id: string;
  osmId?: string;
  name?: string;
  footprint: GeoFootprint;
  /** Best available height. null when unknown. */
  heightMeters: number | null;
  heightQuality: DataQualityClass;
  /** Human-readable provenance, e.g. "osm:height", "osm:building:levels×3.0m". */
  heightSource: string;
  levels: number | null;
  /** Height of the bottom of the volume (OSM min_height); 0 for normal buildings. */
  minHeightMeters: number;
}

/** A thin horizontal shading plate: umbrella, tensile canopy, roof without walls. */
export interface Canopy {
  id: string;
  osmId?: string;
  name?: string;
  kind: 'umbrella' | 'roof' | 'shade-structure';
  footprint: GeoFootprint;
  heightMeters: number | null;
  heightQuality: DataQualityClass;
  heightSource: string;
}

export interface GraphNode {
  id: string;
  lng: number;
  lat: number;
  osmNodeId?: string;
}

export type AccessStatus = 'OPEN' | 'CLOSED' | 'RESTRICTED' | 'UNVERIFIED';
export type WheelchairStatus = 'YES' | 'LIMITED' | 'NO' | 'UNKNOWN';
export type CoveredStatus = 'COVERED' | 'OPEN_AIR' | 'UNKNOWN';

export interface GraphEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  /** Polyline from `fromNodeId` to `toNodeId`. */
  geometry: LngLat[];
  distanceMeters: number;
  /** Access as recorded in the source data (not a regulatory verification). */
  accessStatus: AccessStatus;
  wheelchairStatus: WheelchairStatus;
  surface: string | null;
  /** Signed slope in percent along from→to when known (OSM `incline`), else null. */
  slopePercent: number | null;
  coveredStatus: CoveredStatus;
  isSteps: boolean;
  highway: string;
  name?: string;
  nameAr?: string;
  /** OSM layer; edges on different layers only connect through shared nodes. */
  layer: number;
  /** true when pedestrians may only walk from→to. */
  onewayForPedestrians: boolean;
  /** Walking time at the reference speed (1.2 m/s), before step/slope factors. */
  estimatedWalkingTimeSeconds: number;
  dataSource: string;
  dataQuality: DataQualityClass;
}

export type ServiceType = 'water' | 'rest' | 'toilets' | 'medical' | 'shade';
export type Availability = 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN';

export interface ServicePoint {
  id: string;
  osmId?: string;
  type: ServiceType;
  name: string;
  nameAr?: string;
  lng: number;
  lat: number;
  source: string;
  quality: DataQualityClass;
  availability: Availability;
  lastVerifiedIso: string | null;
  /** Whether the point itself is under cover (indoor, roofed). null = unknown. */
  covered: boolean | null;
  /** Who set `availability`: the dataset, or an operator in ZILL Control. */
  availabilitySource?: 'DATASET' | 'ZILL_CONTROL';
  /** Operator note attached in ZILL Control (if any). */
  controlNote?: string | null;
}

export interface Place {
  id: string;
  name: { ar: string; en: string };
  lng: number;
  lat: number;
  kind: 'origin' | 'destination' | 'both';
  source: string;
}

export type RestrictionStatus = 'OPEN' | 'CLOSED' | 'RESTRICTED' | 'UNVERIFIED';

export interface RouteRestriction {
  id: string;
  datasetId: string;
  edgeIds: string[];
  status: RestrictionStatus;
  reason: string;
  validFromIso: string | null;
  validToIso: string | null;
  /** Where this restriction comes from. Only demo/test sources exist in V1. */
  source: 'ZILL_CONTROL_DEMO' | 'DATASET';
  createdAtIso: string;
  updatedAtIso: string;
}

export interface DataCoverage {
  buildingHeightKnownRatio: number;
  buildingHeightEstimatedRatio: number;
  buildingHeightUnknownRatio: number;
  networkLengthMeters: number;
  wheelchairKnownLengthRatio: number;
  surfaceKnownLengthRatio: number;
  coveredKnownLengthRatio: number;
}

export interface DatasetMetadata {
  id: string;
  mode: DatasetMode;
  name: { ar: string; en: string };
  description: { ar: string; en: string };
  source: string;
  sourceUrl: string | null;
  license: string;
  attribution: string;
  importedAtIso: string;
  /** Timestamp of the upstream data snapshot (e.g. Overpass `timestamp_osm_base`). */
  sourceTimestampIso: string | null;
  /** Routing / study area [west, south, east, north]. */
  bbox: [number, number, number, number];
  /** Obstacle (shadow-caster) coverage, larger than bbox so edge shadows are complete. */
  shadowBbox: [number, number, number, number];
  /** Reference point used for solar geometry and the local metric projection. */
  origin: LngLat;
  buildingCount: number;
  canopyCount: number;
  pathCount: number;
  nodeCount: number;
  serviceCount: number;
  knownHeightsCount: number;
  estimatedHeightsCount: number;
  unknownHeightsCount: number;
  metersPerLevel: number;
  coverage: DataCoverage;
  limitations: { ar: string[]; en: string[] };
  /** Content hash of the dataset layers, used as a cache key. */
  version: string;
}

export interface Dataset {
  metadata: DatasetMetadata;
  buildings: Building[];
  canopies: Canopy[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  services: ServicePoint[];
  places: Place[];
}

export interface SolarPosition {
  timestampIso: string;
  lat: number;
  lng: number;
  /** Apparent altitude above the horizon (refraction-corrected), degrees. */
  altitudeDegrees: number;
  /** Clockwise from true north: 0 = N, 90 = E, 180 = S, 270 = W. */
  azimuthDegrees: number;
  /** Direction shadows point to: azimuth + 180, normalised to [0, 360). */
  shadowBearingDegrees: number;
  isDaylight: boolean;
}

export type ExposureState = 'SHADED' | 'DIRECT_SUN' | 'UNKNOWN' | 'NO_DIRECT_SUN_AT_NIGHT';

export type ExposureReason =
  | 'BUILDING_SHADOW'
  | 'CANOPY_SHADOW'
  | 'COVERED_PATH'
  | 'INSIDE_FOOTPRINT'
  | 'OPEN_SKY'
  | 'UNKNOWN_HEIGHT_OBSTACLE'
  | 'OUTSIDE_DATA_COVERAGE'
  | 'LOW_SUN_TERRAIN_NOT_MODELED'
  | 'NIGHT'
  | 'REST_STOP';

export interface ExposureSegment {
  state: ExposureState;
  reason: ExposureReason;
  /** Quality of the decisive evidence (e.g. SOURCE_REPORTED height that cast the shadow). */
  quality: DataQualityClass;
  startOffsetSeconds: number;
  durationSeconds: number;
  startDistanceMeters: number;
  distanceMeters: number;
  geometry: LngLat[];
}

export interface ExposureMetrics {
  departureIso: string;
  arrivalIso: string;
  totalDistanceMeters: number;
  totalWalkingTimeSeconds: number;
  /** Time spent stopped at a rest point (not walking). */
  restDwellSeconds: number;
  shadedDistanceMeters: number;
  shadedSeconds: number;
  directSunDistanceMeters: number;
  directSunSeconds: number;
  unknownDistanceMeters: number;
  unknownSeconds: number;
  nightSeconds: number;
  /** [lower, upper]: unknown parts counted as shade (lower) or as sun (upper). */
  directSunSecondsRange: [number, number];
  /** Longest run of direct sun, unknown parts counted as sun (conservative). */
  longestContinuousSunSeconds: number;
  /** Longest run of confirmed direct sun only. */
  longestContinuousSunSecondsLowerBound: number;
  /** shaded / (shaded + direct sun) over the evaluated (non-unknown, daylight) parts. */
  shadedShareOfEvaluatedRatio: number | null;
  /** Share of walking time whose exposure state is known (not UNKNOWN). */
  dataCoverageRatio: number;
  /** Shaded seconds by the quality of the evidence that produced the shade. */
  shadeEvidenceSeconds: Record<DataQualityClass, number>;
  /** Σ direct-sun seconds × direct horizontal irradiance; null without weather data. */
  estimatedSolarExposureKJPerSquareMeter: number | null;
}

export type RouteRole = 'fastest' | 'shortest' | 'shade' | 'adaptive' | 'alternative';

export interface RouteStep {
  name: string | null;
  nameAr: string | null;
  distanceMeters: number;
  durationSeconds: number;
  bearingDegrees: number;
  turn: 'start' | 'straight' | 'slight_left' | 'left' | 'sharp_left' | 'slight_right' | 'right' | 'sharp_right' | 'u_turn' | 'arrive' | 'rest';
  isSteps: boolean;
  covered: boolean;
}

export interface Route {
  id: string;
  roles: RouteRole[];
  /** Candidate generator that produced this route (for transparency). */
  generator: string;
  edgeIds: string[];
  geometry: LngLat[];
  segments: ExposureSegment[];
  metrics: ExposureMetrics;
  score: number;
  scoreBreakdown: { walkingSeconds: number; sunTerm: number; continuousTerm: number; unknownTerm: number; penalties: number };
  withinTimeLimit: boolean;
  timeIncreaseOverFastestRatio: number;
  restStop: ServicePoint | null;
  accessibility: {
    stepsCount: number;
    wheelchairVerifiedMeters: number;
    wheelchairUnknownMeters: number;
    wheelchairLimitedMeters: number;
  };
  regulatoryStatus: 'UNVERIFIED' | 'SIMULATED';
  steps: RouteStep[];
  warnings: string[];
}

export type RouteMode = 'fastest' | 'shortest' | 'shade' | 'adaptive';
export type WalkingSpeedPreset = 'slow' | 'normal' | 'fast' | 'custom';

export interface UserPreferences {
  walkingSpeedPreset: WalkingSpeedPreset;
  walkingSpeedMetersPerSecond: number;
  routeMode: RouteMode;
  /** Maximum accepted walking-time increase over the fastest route, percent. */
  maxTimeIncreasePct: number;
  wheelchair: boolean;
  avoidSteps: boolean;
  avoidSteepSlopes: boolean;
  includeRestStop: boolean;
  restDwellMinutes: number;
  /** Optional research override of the score weights. */
  weights?: ScoreWeights;
}

export interface ScoreWeights {
  directSun: number;
  longestContinuousSun: number;
  unknownExposure: number;
}

export interface WeatherSnapshot {
  available: boolean;
  source: string;
  sourceUrl: string;
  fetchedAtIso: string | null;
  observationTimeIso: string | null;
  lat: number;
  lng: number;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  relativeHumidityPct: number | null;
  windSpeedKmh: number | null;
  directRadiationWm2: number | null;
  shortwaveRadiationWm2: number | null;
  cloudCoverPct: number | null;
  uvIndex: number | null;
  /** Hourly direct radiation (instant at hour start, UTC ISO) for exposure integration. */
  hourlyDirectRadiation: { timeIso: string; wm2: number }[];
  error: string | null;
  note: string;
}

export interface AuditLogEntry {
  id: string;
  atIso: string;
  action: 'RESTRICTION_CREATED' | 'RESTRICTION_UPDATED' | 'RESTRICTION_REMOVED' | 'SERVICE_UPDATED' | 'SERVICE_CREATED';
  targetType: 'restriction' | 'service';
  targetId: string;
  datasetId: string;
  previousValue: unknown;
  newValue: unknown;
  actor: string;
}

export interface ResearchTestCase {
  id: string;
  datasetId: string;
  originPlaceId: string;
  destinationPlaceId: string;
  departureIso: string;
  walkingSpeedMetersPerSecond: number;
  closedEdgeIds: string[];
  label: string;
}

export interface ResearchTestResult {
  caseId: string;
  datasetId: string;
  datasetMode: DatasetMode;
  label: string;
  originPlaceId: string;
  destinationPlaceId: string;
  departureIso: string;
  walkingSpeedMetersPerSecond: number;
  closedEdgeIds: string[];
  status: 'OK' | 'NO_ROUTE' | 'ERROR';
  error: string | null;
  baseline: ExposureMetrics | null;
  adaptive: ExposureMetrics | null;
  adaptiveIsBaseline: boolean;
  /** null when the baseline has zero direct-sun time (not computable). */
  sunReductionPct: number | null;
  timeIncreasePct: number | null;
  continuousReductionPct: number | null;
  closedEdgesAvoided: boolean | null;
  candidatesEvaluated: number;
  calculationTimeMs: number;
}
