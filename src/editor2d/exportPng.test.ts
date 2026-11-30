import { describe, expect, it } from 'vitest';
import { computeExportMetrics, EXPORT_MAX_PX, EXPORT_TARGET_PX } from './exportPng';

describe('computeExportMetrics', () => {
  it('targets fixed high-res longest side independent of viewport zoom and clamps to EXPORT_MAX_PX', () => {
    const m = computeExportMetrics(600, 400, 'metric');
    expect(m.planW).toBe(EXPORT_TARGET_PX);
    expect(m.planH).toBe(1600);
    expect(m.planW).toBeLessThanOrEqual(EXPORT_MAX_PX);
    expect(m.footerH).toBeGreaterThanOrEqual(64);
    expect(m.scaleBarCm).toBe(100);
    expect(m.scaleBarPx).toBe(400);
  });

  it('picks clean imperial scale bar lengths', () => {
    const m = computeExportMetrics(1000, 800, 'imperial');
    expect(m.planW).toBe(EXPORT_TARGET_PX);
    expect(m.scaleBarCm).toBeCloseTo(5 * 30.48, 5);
    expect(m.scaleBarPx).toBeGreaterThanOrEqual(100);
    expect(m.scaleBarPx).toBeLessThanOrEqual(m.planW * 0.35);
  });
});
