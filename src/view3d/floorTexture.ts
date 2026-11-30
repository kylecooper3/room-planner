import * as THREE from 'three';
import type { FloorMaterial } from '../types';

/** Real-world size (m) covered by one texture tile; floor UVs are in metres. */
export const FLOOR_TILE_M: Record<FloorMaterial, number> = { wood: 2.4, carpet: 1, tile: 1.2 };
/** Roughness per floor finish. */
export const FLOOR_ROUGHNESS: Record<FloorMaterial, number> = { wood: 0.55, carpet: 1, tile: 0.3 };
/** Real-world size (m) covered by one patio deck texture tile. */
export const PATIO_TILE_M = 2.0;
/** Roughness for weathered outdoor wood deck planks. */
export const PATIO_FLOOR_ROUGHNESS = 0.78;

const cache = new Map<FloorMaterial, THREE.Texture | null>();
let patioCache: THREE.Texture | null | undefined;
const rng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/**
 * Procedural, full-colour floor texture (generated once, shared across views): oak planks ~15 cm wide, 60 cm porcelain
 * tiles, or a fine carpet pile. Deterministic, so it is stable between reloads.
 */
export function floorTexture(kind: FloorMaterial): THREE.Texture | null {
  if (cache.has(kind)) return cache.get(kind)!;
  const S = kind === 'carpet' ? 256 : 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  let tex: THREE.Texture | null = null;
  if (ctx) {
    const r = rng(kind === 'wood' ? 11 : kind === 'tile' ? 23 : 7);
    if (kind === 'wood') {
      const rows = 16, h = S / rows; // 2.4 m / 16 = 15 cm planks
      for (let row = 0; row < rows; row++) {
        let x = -r() * S * 0.5;
        while (x < S) {
          const len = S * (0.35 + r() * 0.45); // 0.85–1.9 m boards
          const l = 50 + r() * 8, sat = 26 + r() * 8, hue = 29 + r() * 4;
          ctx.fillStyle = `hsl(${hue} ${sat}% ${l}%)`;
          ctx.fillRect(x, row * h, len, h);
          // grain streaks along the board
          for (let g = 0; g < 7; g++) {
            const gy = row * h + 2 + r() * (h - 4);
            ctx.fillStyle = `rgba(90,55,25,${0.05 + r() * 0.1})`;
            ctx.fillRect(x, gy, len, 0.6 + r() * 1.4);
          }
          ctx.fillStyle = 'rgba(60,40,20,0.35)';
          ctx.fillRect(x, row * h, 1.5, h); // butt joint
          x += len;
        }
        ctx.fillStyle = 'rgba(60,40,20,0.3)';
        ctx.fillRect(0, row * h, S, 1.5); // long seam
      }
    } else if (kind === 'tile') {
      const n = 2, s = S / n; // 60 cm tiles
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const l = 86 + r() * 3;
        ctx.fillStyle = `hsl(40 6% ${l}%)`;
        ctx.fillRect(i * s, j * s, s, s);
        for (let k = 0; k < 900; k++) { ctx.fillStyle = `rgba(0,0,0,${r() * 0.04})`; ctx.fillRect(i * s + r() * s, j * s + r() * s, 2, 2); }
      }
      ctx.fillStyle = '#b9b6b0';
      for (let i = 0; i <= n; i++) { ctx.fillRect(i * s - 2, 0, 4, S); ctx.fillRect(0, i * s - 2, S, 4); }
    } else {
      ctx.fillStyle = '#b4aca0';
      ctx.fillRect(0, 0, S, S);
      for (let i = 0; i < 9000; i++) {
        ctx.fillStyle = r() > 0.5 ? `rgba(255,255,255,${r() * 0.12})` : `rgba(0,0,0,${r() * 0.1})`;
        ctx.fillRect(r() * S, r() * S, 1.5, 1.5);
      }
    }
    tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.setScalar(1 / FLOOR_TILE_M[kind]);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
  }
  cache.set(kind, tex);
  return tex;
}

/**
 * Procedural weathered outdoor wood deck plank texture (warm cedar/teak slats with dark drainage gaps and subtle
 * grain/fastener detail), cached once and shared across patio/porch rooms.
 */
export function patioFloorTexture(): THREE.Texture | null {
  if (patioCache !== undefined) return patioCache;
  if (typeof document === 'undefined') {
    patioCache = null;
    return null;
  }
  const S = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  let tex: THREE.Texture | null = null;
  if (ctx) {
    const r = rng(41);
    // Dark drainage gap base
    ctx.fillStyle = '#332920';
    ctx.fillRect(0, 0, S, S);
    const rows = 14;
    const h = S / rows; // ~14.3 cm planks across 2.0 m tile
    const gap = 4.5; // crisp shadow gap between deck boards
    for (let row = 0; row < rows; row++) {
      const y = row * h + gap / 2;
      const ph = h - gap;
      let x = -r() * S * 0.45;
      while (x < S) {
        const len = S * (0.45 + r() * 0.5);
        const hue = 27 + r() * 5;
        const sat = 24 + r() * 9;
        const light = 42 + r() * 8;
        ctx.fillStyle = `hsl(${hue} ${sat}% ${light}%)`;
        ctx.fillRect(x, y, len, ph);
        // subtle sun-weathered highlight along top edge of plank
        ctx.fillStyle = 'rgba(255,245,230,0.08)';
        ctx.fillRect(x, y, len, 3);
        // subtle wood grain streaks
        for (let g = 0; g < 9; g++) {
          const gy = y + 3 + r() * (ph - 6);
          ctx.fillStyle = `rgba(55,34,18,${0.06 + r() * 0.1})`;
          ctx.fillRect(x, gy, len, 0.8 + r() * 1.6);
        }
        // subtle fastener dots near butt joint
        if (x > 6 && x < S - 6) {
          ctx.fillStyle = 'rgba(40,30,22,0.5)';
          ctx.fillRect(x, y, 2, ph);
          ctx.beginPath();
          ctx.arc(x + 9, y + ph * 0.25, 2, 0, Math.PI * 2);
          ctx.arc(x + 9, y + ph * 0.75, 2, 0, Math.PI * 2);
          ctx.fill();
        }
        x += len;
      }
    }
    tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.setScalar(1 / PATIO_TILE_M);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
  }
  patioCache = tex;
  return tex;
}
