/**
 * Map styling for ZILL layers. Exposure states are encoded by colour AND line pattern so the
 * map stays readable for colour-blind users:
 *   SHADED      → solid line
 *   DIRECT_SUN  → solid line + repeated sun symbols
 *   UNKNOWN     → dashed line
 *   NIGHT       → dotted line
 */
import type { StyleSpecification } from 'maplibre-gl';

export const LAYER_KEYS = ['basemap', 'coverage', 'buildings', 'heightQuality', 'canopies', 'shadows', 'uncertain', 'network', 'covered', 'closures', 'services', 'places', 'routes'] as const;
export type LayerKey = (typeof LAYER_KEYS)[number];
export type LayerVisibility = Record<LayerKey, boolean>;

export const DEFAULT_VISIBILITY: LayerVisibility = {
  basemap: true,
  coverage: true,
  buildings: true,
  heightQuality: true,
  canopies: true,
  shadows: true,
  uncertain: true,
  network: true,
  covered: true,
  closures: true,
  services: true,
  places: true,
  routes: true,
};

export interface MapPalette {
  shade: string;
  sun: string;
  unknown: string;
  night: string;
  danger: string;
  warning: string;
  network: string;
  covered: string;
  shadowFill: string;
  uncertainFill: string;
  canopy: string;
  building: string;
  buildingKnown: string;
  buildingEstimated: string;
  buildingUnknown: string;
  buildingOutline: string;
  coverage: string;
  alternative: string;
  casing: string;
  place: string;
  user: string;
  background: string;
}

export function paletteFor(theme: 'light' | 'dark'): MapPalette {
  return theme === 'dark'
    ? {
        shade: '#35c78a',
        sun: '#f0a04b',
        unknown: '#9aa8a3',
        night: '#8fa0e0',
        danger: '#e35d5d',
        warning: '#e5b354',
        network: '#6f8a82',
        covered: '#35c78a',
        shadowFill: '#000000',
        uncertainFill: '#5b6b8c',
        canopy: '#367963',
        building: '#3a4f49',
        buildingKnown: '#4f6a62',
        buildingEstimated: '#8a7448',
        buildingUnknown: '#5d5d66',
        buildingOutline: '#0b1a16',
        coverage: '#c5a36a',
        alternative: '#7f8f8a',
        casing: '#091b17',
        place: '#c5a36a',
        user: '#4aa3ff',
        background: '#0d211c',
      }
    : {
        shade: '#1f8a5b',
        sun: '#d9822b',
        unknown: '#6b7975',
        night: '#3c4a7a',
        danger: '#b83a3a',
        warning: '#b07a12',
        network: '#8a9a95',
        covered: '#1f8a5b',
        shadowFill: '#1c2b33',
        uncertainFill: '#5b6b8c',
        canopy: '#367963',
        building: '#c9cfc9',
        buildingKnown: '#a9b8b1',
        buildingEstimated: '#dcc597',
        buildingUnknown: '#b9b3c4',
        buildingOutline: '#7d8a85',
        coverage: '#a07c3c',
        alternative: '#8c9893',
        casing: '#ffffff',
        place: '#10483c',
        user: '#1a73e8',
        background: '#efeadf',
      };
}

/** Used when the remote basemap cannot be reached: ZILL layers on a plain background. */
export function offlineStyle(theme: 'light' | 'dark'): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [{ id: 'offline-background', type: 'background', paint: { 'background-color': paletteFor(theme).background } }],
  };
}

export function basemapUrl(theme: 'light' | 'dark'): string {
  return theme === 'dark'
    ? process.env.NEXT_PUBLIC_BASEMAP_STYLE_DARK || 'https://tiles.openfreemap.org/styles/dark'
    : process.env.NEXT_PUBLIC_BASEMAP_STYLE_LIGHT || 'https://tiles.openfreemap.org/styles/positron';
}

/** A small sun glyph drawn on a canvas (no external sprite or font needed). */
export function sunIcon(color: string, size = 18): { width: number; height: number; data: Uint8Array } | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const m = size / 2;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(m, m, m - 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(m, m, size * 0.17, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(m + Math.cos(a) * size * 0.27, m + Math.sin(a) * size * 0.27);
    ctx.lineTo(m + Math.cos(a) * size * 0.42, m + Math.sin(a) * size * 0.42);
    ctx.stroke();
  }
  const img = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(img.data.buffer) };
}
