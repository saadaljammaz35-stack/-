'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { FeatureCollection, Feature, LineString } from 'geojson';
import type { Map as MlMap, GeoJSONSource } from 'maplibre-gl';
import { Box, Compass, Crosshair, Expand, Minimize, Minus, Plus, Square } from 'lucide-react';
import { useApp } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { apiFetch } from '@/hooks/useFetch';
import { DEVICE_BUILD } from '@/lib/client/api-transport';
import type { LngLat, Route } from '@/types/domain';
import { cx } from '@/components/ui/primitives';
import { DEFAULT_VISIBILITY, basemapUrl, offlineStyle, paletteFor, sunIcon, type LayerKey, type LayerVisibility } from './map-style';

type FC = FeatureCollection;
/** Server responses use a looser feature type; they are valid GeoJSON. */
type LooseFC = { type: 'FeatureCollection'; features: unknown[] };
const EMPTY: FC = { type: 'FeatureCollection', features: [] };
const DATA_LAYERS = ['buildings', 'canopies', 'network', 'services', 'places', 'coverage'] as const;
type DataLayer = (typeof DATA_LAYERS)[number];

export interface MapFeatureInfo {
  kind: 'edge' | 'service' | 'place' | 'building';
  properties: Record<string, unknown>;
  lngLat: LngLat;
}

/**
 * A DOM pin on the map. `content` is rendered (through a portal) inside the marker element; mark the
 * name label inside it with `data-pin-label` so overlapping labels can be hidden. Markers earlier in
 * the list win label collisions and are drawn on top.
 */
export interface ZillMarker {
  id: string;
  lngLat: LngLat;
  content: ReactNode;
}

export interface ZillMapProps {
  datasetId: string;
  bbox: [number, number, number, number];
  ariaLabel: string;
  visible?: Partial<LayerVisibility>;
  is3d?: boolean;
  onToggle3d?: (v: boolean) => void;
  shadows?: { shadow: LooseFC; uncertain: LooseFC } | null;
  routes?: Route[] | null;
  selectedRouteId?: string | null;
  origin?: LngLat | null;
  destination?: LngLat | null;
  userPosition?: { lngLat: LngLat; accuracy: number | null } | null;
  highlightEdgeIds?: string[];
  /** Bump to re-fetch the network layer (e.g. after a closure changed). */
  networkVersion?: number;
  fitTo?: 'bbox' | 'route';
  onMapClick?: (lngLat: LngLat) => void;
  onFeatureClick?: (f: MapFeatureInfo) => void;
  onRouteClick?: (routeId: string) => void;
  /** A click on the map that hit no marker (with no `onMapClick` set). */
  onBackgroundClick?: () => void;
  markers?: ZillMarker[];
  className?: string;
  /** Called when the remote basemap failed and the offline background is shown. */
  onBasemapStatus?: (ok: boolean) => void;
}

function vis(on: boolean): 'visible' | 'none' {
  return on ? 'visible' : 'none';
}

function segmentsFC(route: Route | undefined): FC {
  if (!route) return EMPTY;
  return {
    type: 'FeatureCollection',
    features: route.segments
      .filter((s) => s.geometry.length >= 2)
      .map(
        (s, i): Feature<LineString> => ({
          type: 'Feature',
          id: i,
          geometry: { type: 'LineString', coordinates: s.geometry },
          properties: { state: s.state, reason: s.reason },
        }),
      ),
  };
}

function alternativesFC(routes: Route[] | null | undefined, selected: string | null | undefined): FC {
  if (!routes) return EMPTY;
  return {
    type: 'FeatureCollection',
    features: routes
      .filter((r) => r.id !== selected && r.geometry.length >= 2)
      .map((r, i): Feature<LineString> => ({ type: 'Feature', id: i, geometry: { type: 'LineString', coordinates: r.geometry }, properties: { routeId: r.id } })),
  };
}

function pointsFC(origin?: LngLat | null, destination?: LngLat | null): FC {
  const f: Feature[] = [];
  if (origin) f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: origin }, properties: { role: 'origin' } });
  if (destination) f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: destination }, properties: { role: 'destination' } });
  return { type: 'FeatureCollection', features: f };
}

function circleFC(center: LngLat, radiusM: number): FC {
  const pts: LngLat[] = [];
  const lat = (center[1] * Math.PI) / 180;
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const dx = (radiusM * Math.cos(a)) / (111_320 * Math.cos(lat));
    const dy = (radiusM * Math.sin(a)) / 110_540;
    pts.push([center[0] + dx, center[1] + dy]);
  }
  return { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties: {} }] };
}

export function ZillMap(props: ZillMapProps) {
  const { t, isRtl } = useI18n();
  const theme = useApp((s) => s.theme);
  const containerRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const mlRef = useRef<typeof import('maplibre-gl') | null>(null);
  const frameRef = useRef(0);
  /** Lays pin labels out on the next frame (set below, once the marker elements exist). */
  const scheduleLabelsRef = useRef<() => void>(() => undefined);
  const dataRef = useRef<Partial<Record<DataLayer, FC>>>({});
  const propsRef = useRef(props);
  const [ready, setReady] = useState(0); // increments every time ZILL layers are (re)installed
  const [basemapOk, setBasemapOk] = useState<boolean | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  // Errors are tagged with what failed ('init' or a dataset id) so a dataset switch hides stale ones.
  const [loadFailure, setLoadError] = useState<{ scope: string; message: string } | null>(null);
  const loadError = loadFailure && (loadFailure.scope === 'init' || loadFailure.scope === props.datasetId) ? loadFailure.message : null;

  const visible: LayerVisibility = { ...DEFAULT_VISIBILITY, ...props.visible };
  const visRef = useRef(visible);
  // Map event handlers run outside React: keep their view of the latest props current.
  useLayoutEffect(() => {
    propsRef.current = props;
    visRef.current = visible;
  });

  /** (Re)create all ZILL sources and layers on the current style. */
  const install = useCallback((map: MlMap, th: 'light' | 'dark') => {
    const p = paletteFor(th);
    const d = dataRef.current;
    const pr = propsRef.current;
    const add = (id: string, data: FC) => {
      if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data });
    };
    add('zill-coverage', d.coverage ?? EMPTY);
    add('zill-buildings', d.buildings ?? EMPTY);
    add('zill-canopies', d.canopies ?? EMPTY);
    add('zill-network', d.network ?? EMPTY);
    add('zill-services', d.services ?? EMPTY);
    add('zill-places', d.places ?? EMPTY);
    add('zill-shadow', (pr.shadows?.shadow as FC | undefined) ?? EMPTY);
    add('zill-uncertain', (pr.shadows?.uncertain as FC | undefined) ?? EMPTY);
    add('zill-alternatives', alternativesFC(pr.routes, pr.selectedRouteId));
    add('zill-segments', segmentsFC(pr.routes?.find((r) => r.id === pr.selectedRouteId)));
    add('zill-endpoints', pointsFC(pr.origin, pr.destination));
    add('zill-user-acc', EMPTY);
    add('zill-user', EMPTY);
    add('zill-highlight', EMPTY);

    const icon = sunIcon(p.sun);
    if (icon && !map.hasImage('zill-sun')) map.addImage('zill-sun', icon, { pixelRatio: 1 });

    const v = visRef.current;
    const qualityColor = ['match', ['get', 'heightQuality'], 'UNKNOWN', p.buildingUnknown, 'ESTIMATED', p.buildingEstimated, p.buildingKnown] as unknown as string;
    const layers: Parameters<MlMap['addLayer']>[0][] = [
      { id: 'zill-shadow-fill', type: 'fill', source: 'zill-shadow', paint: { 'fill-color': p.shadowFill, 'fill-opacity': th === 'dark' ? 0.45 : 0.28 }, layout: { visibility: vis(v.shadows) } },
      { id: 'zill-uncertain-fill', type: 'fill', source: 'zill-uncertain', paint: { 'fill-color': p.uncertainFill, 'fill-opacity': 0.18 }, layout: { visibility: vis(v.uncertain) } },
      { id: 'zill-uncertain-line', type: 'line', source: 'zill-uncertain', paint: { 'line-color': p.uncertainFill, 'line-width': 1, 'line-dasharray': [2, 2] }, layout: { visibility: vis(v.uncertain) } },
      { id: 'zill-canopies-fill', type: 'fill', source: 'zill-canopies', paint: { 'fill-color': p.canopy, 'fill-opacity': 0.35, 'fill-outline-color': p.canopy }, layout: { visibility: vis(v.canopies) } },
      { id: 'zill-buildings-fill', type: 'fill', source: 'zill-buildings', paint: { 'fill-color': v.heightQuality ? qualityColor : p.building, 'fill-opacity': 0.85 }, layout: { visibility: vis(v.buildings && !pr.is3d) } },
      { id: 'zill-buildings-outline', type: 'line', source: 'zill-buildings', filter: ['!=', ['get', 'heightQuality'], 'UNKNOWN'], paint: { 'line-color': p.buildingOutline, 'line-width': 0.8 }, layout: { visibility: vis(v.buildings && !pr.is3d) } },
      // Unknown height → dashed outline (pattern, not only colour).
      { id: 'zill-buildings-outline-unknown', type: 'line', source: 'zill-buildings', filter: ['==', ['get', 'heightQuality'], 'UNKNOWN'], paint: { 'line-color': p.buildingOutline, 'line-width': 1.4, 'line-dasharray': [2, 1.5] }, layout: { visibility: vis(v.buildings && !pr.is3d) } },
      {
        id: 'zill-buildings-3d',
        type: 'fill-extrusion',
        source: 'zill-buildings',
        paint: { 'fill-extrusion-color': v.heightQuality ? qualityColor : p.building, 'fill-extrusion-height': ['get', 'heightForDisplay'], 'fill-extrusion-base': ['coalesce', ['get', 'minHeight'], 0], 'fill-extrusion-opacity': 0.85 },
        layout: { visibility: vis(v.buildings && !!pr.is3d) },
      },
      { id: 'zill-network-line', type: 'line', source: 'zill-network', paint: { 'line-color': p.network, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1, 18, 3] }, layout: { visibility: vis(v.network), 'line-cap': 'round' } },
      { id: 'zill-network-steps', type: 'line', source: 'zill-network', filter: ['==', ['get', 'steps'], true], paint: { 'line-color': p.network, 'line-width': 5, 'line-dasharray': [0.4, 0.6] }, layout: { visibility: vis(v.network) } },
      { id: 'zill-covered-line', type: 'line', source: 'zill-network', filter: ['==', ['get', 'covered'], 'COVERED'], paint: { 'line-color': p.covered, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 18, 6], 'line-opacity': 0.55 }, layout: { visibility: vis(v.covered), 'line-cap': 'round' } },
      { id: 'zill-closures-line', type: 'line', source: 'zill-network', filter: ['in', ['get', 'restriction'], ['literal', ['CLOSED', 'RESTRICTED', 'UNVERIFIED']]], paint: { 'line-color': ['match', ['get', 'restriction'], 'CLOSED', p.danger, p.warning], 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 18, 8], 'line-dasharray': [1.2, 0.8] }, layout: { visibility: vis(v.closures) } },
      { id: 'zill-highlight-line', type: 'line', source: 'zill-highlight', paint: { 'line-color': p.coverage, 'line-width': 8, 'line-opacity': 0.8 }, layout: { 'line-cap': 'round' } },
      { id: 'zill-alt-line', type: 'line', source: 'zill-alternatives', paint: { 'line-color': p.alternative, 'line-width': 5, 'line-opacity': 0.7 }, layout: { visibility: vis(v.routes), 'line-cap': 'round', 'line-join': 'round' } },
      { id: 'zill-seg-casing', type: 'line', source: 'zill-segments', paint: { 'line-color': p.casing, 'line-width': 10 }, layout: { visibility: vis(v.routes), 'line-cap': 'round', 'line-join': 'round' } },
      { id: 'zill-seg-shaded', type: 'line', source: 'zill-segments', filter: ['==', ['get', 'state'], 'SHADED'], paint: { 'line-color': p.shade, 'line-width': 6 }, layout: { visibility: vis(v.routes), 'line-cap': 'round', 'line-join': 'round' } },
      { id: 'zill-seg-sun', type: 'line', source: 'zill-segments', filter: ['==', ['get', 'state'], 'DIRECT_SUN'], paint: { 'line-color': p.sun, 'line-width': 6 }, layout: { visibility: vis(v.routes), 'line-cap': 'round', 'line-join': 'round' } },
      { id: 'zill-seg-unknown', type: 'line', source: 'zill-segments', filter: ['==', ['get', 'state'], 'UNKNOWN'], paint: { 'line-color': p.unknown, 'line-width': 6, 'line-dasharray': [1.6, 1.1] }, layout: { visibility: vis(v.routes), 'line-join': 'round' } },
      { id: 'zill-seg-night', type: 'line', source: 'zill-segments', filter: ['==', ['get', 'state'], 'NO_DIRECT_SUN_AT_NIGHT'], paint: { 'line-color': p.night, 'line-width': 6, 'line-dasharray': [0.1, 1.6] }, layout: { visibility: vis(v.routes), 'line-cap': 'round' } },
      { id: 'zill-seg-sun-icons', type: 'symbol', source: 'zill-segments', filter: ['==', ['get', 'state'], 'DIRECT_SUN'], layout: { visibility: vis(v.routes), 'symbol-placement': 'line', 'symbol-spacing': 46, 'icon-image': 'zill-sun', 'icon-size': 0.9, 'icon-allow-overlap': true, 'icon-rotation-alignment': 'viewport' } },
      { id: 'zill-services-circle', type: 'circle', source: 'zill-services', paint: { 'circle-radius': 6, 'circle-color': ['match', ['get', 'availability'], 'UNAVAILABLE', p.danger, 'UNKNOWN', p.unknown, p.shade], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }, layout: { visibility: vis(v.services) } },
      { id: 'zill-places-circle', type: 'circle', source: 'zill-places', paint: { 'circle-radius': 5, 'circle-color': p.place, 'circle-stroke-color': p.coverage, 'circle-stroke-width': 2 }, layout: { visibility: vis(v.places) } },
      { id: 'zill-coverage-line', type: 'line', source: 'zill-coverage', filter: ['==', ['get', 'kind'], 'routing'], paint: { 'line-color': p.coverage, 'line-width': 2, 'line-dasharray': [3, 2] }, layout: { visibility: vis(v.coverage) } },
      { id: 'zill-endpoints-circle', type: 'circle', source: 'zill-endpoints', paint: { 'circle-radius': 9, 'circle-color': ['match', ['get', 'role'], 'origin', p.shade, p.sun], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } },
      { id: 'zill-user-acc-fill', type: 'fill', source: 'zill-user-acc', paint: { 'fill-color': p.user, 'fill-opacity': 0.12 } },
      { id: 'zill-user-dot', type: 'circle', source: 'zill-user', paint: { 'circle-radius': 7, 'circle-color': p.user, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } },
    ];
    for (const l of layers) if (!map.getLayer(l.id)) map.addLayer(l);
    setReady((n) => n + 1);
  }, []);

  // ---- Create the map once ------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    (async () => {
      try {
        const ml = await import('maplibre-gl');
        if (cancelled || !containerRef.current) return;
        mlRef.current = ml;
        // The iOS shell types files by extension and may not know `.mjs`; a module worker served
        // with a non-JavaScript type would not start, so the app build ships a `.js` copy.
        ml.setWorkerUrl(DEVICE_BUILD ? '/vendor/maplibre/maplibre-gl-worker.js' : '/vendor/maplibre/maplibre-gl-worker.mjs');
        const th = useApp.getState().theme;
        const [w, s, e, n] = propsRef.current.bbox;
        const map = new ml.Map({
          container: containerRef.current,
          style: basemapUrl(th),
          bounds: [
            [w, s],
            [e, n],
          ],
          fitBoundsOptions: { padding: 32 },
          attributionControl: { compact: true, customAttribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · ZILL' },
          maxPitch: 70,
          cooperativeGestures: false,
        });
        mapRef.current = map;
        let styleLoaded = false;
        const toOffline = () => {
          if (styleLoaded || cancelled) return;
          setBasemapOk(false);
          map.setStyle(offlineStyle(useApp.getState().theme), { diff: false });
        };
        fallbackTimer = setTimeout(toOffline, 9000);
        map.on('error', (ev) => {
          // A style/basemap error before the style loaded → fall back to the offline background.
          if (!styleLoaded && !(ev as unknown as { sourceId?: string }).sourceId) toOffline();
        });
        // One line for the app log (the iOS Simulator check in CI looks for it).
        if (DEVICE_BUILD) map.once('idle', () => console.info('[zill] map ready (layers rendered)'));
        map.on('move', () => scheduleLabelsRef.current());
        map.on('style.load', () => {
          styleLoaded = true;
          if (fallbackTimer) clearTimeout(fallbackTimer);
          const offline = !!map.getLayer('offline-background');
          setBasemapOk(!offline);
          install(map, useApp.getState().theme);
        });
        map.on('click', (ev) => {
          const pr = propsRef.current;
          const ll: LngLat = [Math.round(ev.lngLat.lng * 1e6) / 1e6, Math.round(ev.lngLat.lat * 1e6) / 1e6];
          // Pins handle their own clicks (they sit inside the map's DOM, so the click reaches here too).
          const target = ev.originalEvent?.target;
          if (target instanceof Element && target.closest('[data-zill-marker]')) return;
          if (!pr.onMapClick) pr.onBackgroundClick?.();
          if (pr.onMapClick) {
            pr.onMapClick(ll);
            return;
          }
          if (!pr.onFeatureClick && !pr.onRouteClick) return;
          const ids = ['zill-alt-line', 'zill-services-circle', 'zill-places-circle', 'zill-network-line', 'zill-buildings-fill', 'zill-buildings-3d'].filter((id) => map.getLayer(id));
          const box: [[number, number], [number, number]] = [
            [ev.point.x - 6, ev.point.y - 6],
            [ev.point.x + 6, ev.point.y + 6],
          ];
          const hits = map.queryRenderedFeatures(box, { layers: ids });
          const top = hits[0];
          if (!top) return;
          const lid = top.layer.id;
          const pp = (top.properties ?? {}) as Record<string, unknown>;
          if (lid === 'zill-alt-line' && pr.onRouteClick) pr.onRouteClick(String(pp.routeId));
          else if (pr.onFeatureClick) {
            const kind = lid.startsWith('zill-services') ? 'service' : lid.startsWith('zill-places') ? 'place' : lid.startsWith('zill-network') ? 'edge' : 'building';
            pr.onFeatureClick({ kind, properties: pp, lngLat: ll });
          }
        });
        for (const id of ['zill-alt-line', 'zill-services-circle', 'zill-places-circle', 'zill-network-line']) {
          map.on('mouseenter', id, () => {
            if (propsRef.current.onFeatureClick || propsRef.current.onRouteClick) map.getCanvas().style.cursor = 'pointer';
          });
          map.on('mouseleave', id, () => {
            map.getCanvas().style.cursor = propsRef.current.onMapClick ? 'crosshair' : '';
          });
        }
      } catch (err) {
        setLoadError({ scope: 'init', message: err instanceof Error ? err.message : 'map init failed' });
      }
    })();
    return () => {
      cancelled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [install]);

  // ---- Theme switch: swap basemap, layers are reinstalled on style.load --------------------
  const firstTheme = useRef(theme);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || theme === firstTheme.current) return;
    firstTheme.current = theme;
    map.setStyle(basemapOk === false ? offlineStyle(theme) : basemapUrl(theme), { diff: false });
  }, [theme, basemapOk]);

  useEffect(() => {
    if (basemapOk !== null) propsRef.current.onBasemapStatus?.(basemapOk);
  }, [basemapOk]);

  // ---- Static dataset layers ----------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    dataRef.current = {};
    const scope = props.datasetId;
    (async () => {
      try {
        const res = await Promise.all(DATA_LAYERS.map((l) => apiFetch<FC>(`/api/datasets/${encodeURIComponent(props.datasetId)}/layers/${l}`)));
        if (!alive) return;
        DATA_LAYERS.forEach((l, i) => (dataRef.current[l] = res[i]));
        const map = mapRef.current;
        if (map) for (const l of DATA_LAYERS) (map.getSource(`zill-${l}`) as GeoJSONSource | undefined)?.setData(dataRef.current[l] ?? EMPTY);
      } catch (e) {
        if (alive) setLoadError({ scope, message: e instanceof Error ? e.message : 'layer load failed' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [props.datasetId]);

  useEffect(() => {
    if (!props.networkVersion) return;
    let alive = true;
    apiFetch<FC>(`/api/datasets/${encodeURIComponent(props.datasetId)}/layers/network`)
      .then((fc) => {
        if (!alive) return;
        dataRef.current.network = fc;
        (mapRef.current?.getSource('zill-network') as GeoJSONSource | undefined)?.setData(fc);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [props.networkVersion, props.datasetId]);

  // ---- Dynamic data -------------------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('zill-shadow') as GeoJSONSource | undefined)?.setData((props.shadows?.shadow as FC | undefined) ?? EMPTY);
    (map.getSource('zill-uncertain') as GeoJSONSource | undefined)?.setData((props.shadows?.uncertain as FC | undefined) ?? EMPTY);
  }, [props.shadows, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('zill-alternatives') as GeoJSONSource | undefined)?.setData(alternativesFC(props.routes, props.selectedRouteId));
    (map.getSource('zill-segments') as GeoJSONSource | undefined)?.setData(segmentsFC(props.routes?.find((r) => r.id === props.selectedRouteId)));
  }, [props.routes, props.selectedRouteId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('zill-endpoints') as GeoJSONSource | undefined)?.setData(pointsFC(props.origin, props.destination));
  }, [props.origin, props.destination, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const u = props.userPosition;
    (map.getSource('zill-user') as GeoJSONSource | undefined)?.setData(u ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: u.lngLat }, properties: {} }] } : EMPTY);
    (map.getSource('zill-user-acc') as GeoJSONSource | undefined)?.setData(u && u.accuracy ? circleFC(u.lngLat, Math.min(u.accuracy, 500)) : EMPTY);
  }, [props.userPosition, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const ids = new Set(props.highlightEdgeIds ?? []);
    const net = dataRef.current.network;
    const fc: FC = ids.size && net ? { type: 'FeatureCollection', features: net.features.filter((f) => ids.has(String((f.properties as { id?: string })?.id))) } : EMPTY;
    (map.getSource('zill-highlight') as GeoJSONSource | undefined)?.setData(fc);
  }, [props.highlightEdgeIds, ready]);

  // ---- Visibility & 2D/3D ---------------------------------------------------------------------
  const visKey = JSON.stringify(visible);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const v = visRef.current;
    const set = (id: string, on: boolean) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', vis(on));
    set('zill-shadow-fill', v.shadows);
    set('zill-uncertain-fill', v.uncertain);
    set('zill-uncertain-line', v.uncertain);
    set('zill-canopies-fill', v.canopies);
    set('zill-buildings-fill', v.buildings && !props.is3d);
    set('zill-buildings-outline', v.buildings && !props.is3d);
    set('zill-buildings-outline-unknown', v.buildings && !props.is3d);
    set('zill-buildings-3d', v.buildings && !!props.is3d);
    set('zill-network-line', v.network);
    set('zill-network-steps', v.network);
    set('zill-covered-line', v.covered);
    set('zill-closures-line', v.closures);
    for (const id of ['zill-alt-line', 'zill-seg-casing', 'zill-seg-shaded', 'zill-seg-sun', 'zill-seg-unknown', 'zill-seg-night', 'zill-seg-sun-icons']) set(id, v.routes);
    set('zill-services-circle', v.services);
    set('zill-places-circle', v.places);
    set('zill-coverage-line', v.coverage);
    const p = paletteFor(useApp.getState().theme);
    const qc = ['match', ['get', 'heightQuality'], 'UNKNOWN', p.buildingUnknown, 'ESTIMATED', p.buildingEstimated, p.buildingKnown] as unknown as string;
    if (map.getLayer('zill-buildings-fill')) map.setPaintProperty('zill-buildings-fill', 'fill-color', v.heightQuality ? qc : p.building);
    if (map.getLayer('zill-buildings-3d')) map.setPaintProperty('zill-buildings-3d', 'fill-extrusion-color', v.heightQuality ? qc : p.building);
    // Basemap = every style layer that is not ours. While a new style is loading (theme switch,
    // offline fallback) getStyle() is undefined; `ready` changes once ZILL layers are installed on
    // the new style, and this effect runs again then.
    for (const l of map.getStyle()?.layers ?? []) if (!l.id.startsWith('zill-') && l.id !== 'offline-background') map.setLayoutProperty(l.id, 'visibility', vis(v.basemap));
  }, [visKey, props.is3d, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ pitch: props.is3d ? 55 : 0, duration: 600 });
  }, [props.is3d]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = props.onMapClick ? 'crosshair' : '';
  }, [props.onMapClick, ready]);

  // ---- Pins (DOM markers) ----------------------------------------------------------------------
  // One element per marker id, created on the client only; React renders each pin's content into
  // its element through a portal, and MapLibre positions the element.
  const markerIdsKey = (props.markers ?? [])
    .map((m) => m.id)
    .sort()
    .join('\n');
  const markerEls = useMemo(() => {
    const els = new Map<string, HTMLDivElement>();
    if (typeof document === 'undefined' || !markerIdsKey) return els;
    for (const id of markerIdsKey.split('\n')) {
      const el = document.createElement('div');
      el.dataset.zillMarker = id;
      els.set(id, el);
    }
    return els;
  }, [markerIdsKey]);
  const markerPosKey = (props.markers ?? []).map((m) => `${m.id}@${m.lngLat.join(',')}`).join('\n');
  const mapReady = ready > 0;

  /** Hide pin labels that would overlap a higher-priority pin or label (greedy, in list order). */
  const layoutLabels = useCallback(() => {
    const list = propsRef.current.markers ?? [];
    const taken: DOMRect[] = [];
    const overlaps = (r: DOMRect) => taken.some((o) => r.left < o.right && r.right > o.left && r.top < o.bottom && r.bottom > o.top);
    const pins: { el: HTMLDivElement; label: HTMLElement | null }[] = [];
    list.forEach((m, i) => {
      const el = markerEls.get(m.id);
      if (!el || !el.isConnected) return;
      el.style.zIndex = String(list.length - i);
      pins.push({ el, label: el.querySelector<HTMLElement>('[data-pin-label]') });
    });
    // Every pin body is an obstacle; labels are placed in priority order around them.
    for (const p of pins) {
      const body = p.el.firstElementChild;
      if (body) taken.push(body.getBoundingClientRect());
    }
    // A label cut off by the map's edge reads as broken: treat the edge as an obstacle too.
    const box = wrapRef.current?.getBoundingClientRect();
    const inside = (r: DOMRect) => !box || (r.left >= box.left + 2 && r.right <= box.right - 2 && r.top >= box.top && r.bottom <= box.bottom);
    for (const p of pins) {
      if (!p.label) continue;
      const r = p.label.getBoundingClientRect();
      const free = r.width > 0 && inside(r) && !overlaps(r);
      if (free) taken.push(r);
      p.el.toggleAttribute('data-label-hidden', !free);
    }
  }, [markerEls]);
  useLayoutEffect(() => {
    scheduleLabelsRef.current = () => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = requestAnimationFrame(layoutLabels);
    };
  }, [layoutLabels]);
  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  useEffect(() => {
    const map = mapRef.current;
    const ml = mlRef.current;
    if (!map || !ml || !mapReady) return;
    const added: InstanceType<typeof ml.Marker>[] = [];
    for (const m of propsRef.current.markers ?? []) {
      const el = markerEls.get(m.id);
      if (el) added.push(new ml.Marker({ element: el, anchor: 'center' }).setLngLat(m.lngLat).addTo(map));
    }
    scheduleLabelsRef.current();
    return () => added.forEach((mk) => mk.remove());
  }, [mapReady, markerEls, markerPosKey]);

  // Selection or label text changed → lay the labels out again after React has painted.
  useEffect(() => {
    if (mapReady) scheduleLabelsRef.current();
  }, [props.markers, mapReady]);

  // ---- Fit ----------------------------------------------------------------------------------
  const fitRoute = useCallback(() => {
    const map = mapRef.current;
    const pr = propsRef.current;
    if (!map) return;
    const r = pr.routes?.find((x) => x.id === pr.selectedRouteId);
    if (pr.fitTo === 'route' && r && r.geometry.length) {
      let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of r.geometry) {
        w = Math.min(w, x);
        s = Math.min(s, y);
        e = Math.max(e, x);
        n = Math.max(n, y);
      }
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: 48, duration: 500, maxZoom: 18.5 },
      );
    } else {
      const [w, s, e, n] = pr.bbox;
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: 32, duration: 500 },
      );
    }
  }, []);

  useEffect(() => {
    if (ready && props.fitTo === 'route') fitRoute();
  }, [props.selectedRouteId, props.fitTo, ready, fitRoute]);

  const bboxKey = props.bbox.join(',');
  const firstBbox = useRef(bboxKey);
  useEffect(() => {
    if (bboxKey === firstBbox.current) return;
    firstBbox.current = bboxKey;
    fitRoute();
  }, [bboxKey, fitRoute]);

  // ---- Fullscreen -----------------------------------------------------------------------------
  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrapRef.current?.requestFullscreen?.().catch(() => undefined);
  };

  const ctrlBtn = 'pressable flex size-10 items-center justify-center text-fg hover:bg-fill focus-visible:z-10';
  return (
    <div ref={wrapRef} className={cx('relative overflow-hidden bg-surface-2', props.className)} data-testid="zill-map">
      <div ref={containerRef} className="h-full w-full" role="region" aria-label={props.ariaLabel} />
      {/* Zoom in one top corner, map tools in the other: short phone maps keep the attribution clear. */}
      <div className={cx('absolute top-3 z-10 flex flex-col gap-2', isRtl ? 'left-3' : 'right-3')}>
        <div className="glass flex flex-col overflow-hidden rounded-[14px]">
          <button type="button" className={ctrlBtn} onClick={() => mapRef.current?.zoomIn()} aria-label={t('map.zoomIn')} title={t('map.zoomIn')}>
            <Plus className="size-4" aria-hidden />
          </button>
          <button type="button" className={cx(ctrlBtn, 'border-t border-line')} onClick={() => mapRef.current?.zoomOut()} aria-label={t('map.zoomOut')} title={t('map.zoomOut')}>
            <Minus className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <div className={cx('absolute top-3 z-10 flex flex-col gap-2', isRtl ? 'right-3' : 'left-3')}>
        <div className="glass flex flex-col overflow-hidden rounded-[14px]">
          <button type="button" className={ctrlBtn} onClick={fitRoute} aria-label={t('map.recenter')} title={t('map.recenter')} data-testid="map-recenter">
            <Crosshair className="size-4" aria-hidden />
          </button>
          <button type="button" className={cx(ctrlBtn, 'border-t border-line')} onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: props.is3d ? 55 : 0 })} aria-label={t('map.resetBearing')} title={t('map.resetBearing')}>
            <Compass className="size-4" aria-hidden />
          </button>
          {props.onToggle3d ? (
            <button type="button" className={cx(ctrlBtn, 'border-t border-line')} onClick={() => props.onToggle3d?.(!props.is3d)} aria-pressed={!!props.is3d} aria-label={props.is3d ? t('map.view2d') : t('map.view3d')} title={props.is3d ? t('map.view2d') : t('map.view3d')} data-testid="map-3d">
              {props.is3d ? <Square className="size-4" aria-hidden /> : <Box className="size-4" aria-hidden />}
            </button>
          ) : null}
          <button type="button" className={cx(ctrlBtn, 'border-t border-line')} onClick={toggleFullscreen} aria-pressed={fullscreen} aria-label={t('map.fullscreen')} title={t('map.fullscreen')}>
            {fullscreen ? <Minimize className="size-4" aria-hidden /> : <Expand className="size-4" aria-hidden />}
          </button>
        </div>
      </div>
      {mapReady
        ? props.markers?.map((m) => {
            const el = markerEls.get(m.id);
            return el ? createPortal(m.content, el, m.id) : null;
          })
        : null}
      {basemapOk === false ? (
        <p role="status" className="glass absolute bottom-[calc(var(--map-bottom,0px)+2rem)] start-3 z-10 max-w-[80%] rounded-full px-3 py-1.5 text-xs text-fg">
          {t('map.basemapUnavailable')}
        </p>
      ) : null}
      {loadError ? (
        <p role="alert" className="absolute inset-x-3 top-3 z-10 rounded-2xl bg-danger px-3 py-2 text-sm text-white">
          {t('common.error')}: {loadError}
        </p>
      ) : null}
    </div>
  );
}

export type { LayerKey, LayerVisibility };
