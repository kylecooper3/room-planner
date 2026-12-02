import { CM_PER_FOOT, type UnitSystem } from '../types';
import { THEME } from '../theme';
import { polygonArea } from '../core/geometry';
import { formatArea, formatLength } from '../core/units';
import { useStore } from '../store/store';
import { selectActiveRoom } from '../store/selectors';

const MARGIN_CM = 40;
/** Fixed high-res target size on the longest side (independent of live viewport zoom), clamped to browser limits. */
export const EXPORT_TARGET_PX = 2400;
export const EXPORT_MAX_PX = 8192;

export interface ExportMetrics {
  /** Plan raster width/height in px (excluding footer). */
  planW: number;
  planH: number;
  /** Footer height in px. */
  footerH: number;
  /** Effective px per cm on the exported canvas. */
  pxPerCm: number;
  /** Graphic scale bar length in cm and px. */
  scaleBarCm: number;
  scaleBarPx: number;
}

/** Computes fixed-DPI export dimensions and a clean round scale-bar length independent of viewport zoom. */
export function computeExportMetrics(vw: number, vh: number, units: UnitSystem): ExportMetrics {
  const longest = Math.max(vw, vh, 1);
  const pxPerCm = Math.min(EXPORT_MAX_PX, EXPORT_TARGET_PX) / longest;
  const planW = Math.min(EXPORT_MAX_PX, Math.max(1, Math.round(vw * pxPerCm)));
  const planH = Math.min(EXPORT_MAX_PX, Math.max(1, Math.round(vh * pxPerCm)));
  const footerH = Math.round(Math.max(64, Math.min(104, planW * 0.04)));

  const candidates = units === 'imperial'
    ? [1, 2, 5, 10, 20, 50].map((ft) => ft * CM_PER_FOOT)
    : [50, 100, 200, 500, 1000, 2000];
  const idealPx = Math.max(100, Math.min(planW * 0.16, 420));
  let scaleBarCm = candidates[0];
  let bestDiff = Infinity;
  for (const c of candidates) {
    const px = c * pxPerCm;
    if (px > planW * 0.35) continue;
    const diff = Math.abs(px - idealPx);
    if (diff < bestDiff) { bestDiff = diff; scaleBarCm = c; }
  }
  return { planW, planH, footerH, pxPerCm, scaleBarCm, scaleBarPx: Math.round(scaleBarCm * pxPerCm) };
}

/** Renders the current 2D plan (active room + layout, no UI chrome) to a presentation-grade PNG with scale bar & footer. */
export const exportPlanPng = async (): Promise<Blob> => {
  const svg = document.querySelector<SVGSVGElement>('svg[data-testid="plan-svg"]:not([data-readonly="true"])');
  const bounds = svg?.getAttribute('data-bounds');
  if (!svg || !bounds) throw new Error('No room to export');
  const [minX, minY, maxX, maxY] = bounds.split(' ').map(Number);
  const vx = minX - MARGIN_CM, vy = minY - MARGIN_CM, vw = maxX - minX + 2 * MARGIN_CM, vh = maxY - minY + 2 * MARGIN_CM;

  const st = useStore.getState();
  const room = selectActiveRoom(st);
  const units = st.project.units;
  const { planW, planH, footerH, scaleBarCm, scaleBarPx } = computeExportMetrics(vw, vh, units);
  const totalH = Math.min(EXPORT_MAX_PX, planH + footerH);
  const drawH = totalH - footerH;

  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('[data-chrome]').forEach((el) => el.remove());
  clone.querySelector('[data-plan-root]')?.removeAttribute('transform');
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
  clone.setAttribute('width', String(planW));
  clone.setAttribute('height', String(drawH));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));

  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render the plan'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = planW;
    canvas.height = totalH;
    const c = canvas.getContext('2d');
    if (!c) throw new Error('Canvas unavailable');
    c.fillStyle = THEME.planBg;
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.drawImage(img, 0, 0, planW, drawH);

    // Subtle presentation footer: room title + area on the left, graphic scale bar on the right.
    const padX = Math.round(Math.max(24, planW * 0.025));
    const y0 = drawH;
    c.fillStyle = THEME.surface;
    c.fillRect(0, y0, planW, footerH);
    c.strokeStyle = THEME.border;
    c.lineWidth = Math.max(1, Math.round(footerH * 0.02));
    c.beginPath();
    c.moveTo(0, y0 + 0.5);
    c.lineTo(planW, y0 + 0.5);
    c.stroke();

    const title = room ? room.name : st.project.name || 'Floor Plan';
    const areaText = room && room.points.length >= 3 ? formatArea(polygonArea(room.points), units) : null;
    const subtitle = [areaText, room && st.project.name ? st.project.name : null].filter(Boolean).join(' · ');
    const titleSize = Math.round(footerH * 0.29);
    const subSize = Math.round(footerH * 0.21);
    const font = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.fillStyle = THEME.text;
    c.font = `600 ${titleSize}px ${font}`;
    c.fillText(title, padX, y0 + (subtitle ? footerH * 0.38 : footerH * 0.5));
    if (subtitle) {
      c.fillStyle = THEME.text2;
      c.font = `400 ${subSize}px ${font}`;
      c.fillText(subtitle, padX, y0 + footerH * 0.7);
    }

    // Graphic scale bar (two alternating segments + end ticks + label).
    if (scaleBarPx >= 24) {
      const barH = Math.max(6, Math.round(footerH * 0.1));
      const barX = planW - padX - scaleBarPx;
      const barY = y0 + Math.round(footerH * 0.58);
      const half = Math.round(scaleBarPx / 2);
      c.fillStyle = THEME.text;
      c.fillRect(barX, barY, half, barH);
      c.fillStyle = THEME.planBg;
      c.fillRect(barX + half, barY, scaleBarPx - half, barH);
      c.strokeStyle = THEME.text;
      c.lineWidth = Math.max(1.5, Math.round(footerH * 0.02));
      c.strokeRect(barX, barY, scaleBarPx, barH);

      c.fillStyle = THEME.text;
      c.font = `500 ${subSize}px ${font}`;
      c.textAlign = 'left';
      c.fillText('0', barX, barY - Math.round(barH * 1.4));
      c.textAlign = 'right';
      c.fillText(formatLength(scaleBarCm, units), barX + scaleBarPx, barY - Math.round(barH * 1.4));
    }

    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
};
