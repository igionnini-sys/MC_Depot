import { describe, expect, it } from 'vitest';
import { grossUpBisection, grossUpPiecewiseLinear } from './grossUp';

describe('grossUp utilities', () => {
  it('handles zero, negative, exempt, and clamped inputs in grossUpPiecewiseLinear', () => {
    expect(grossUpPiecewiseLinear(0, 10000, 0.5, 1000, 0.25)).toBe(0);
    expect(grossUpPiecewiseLinear(-500, 10000, 0.5, 1000, 0.25)).toBe(0);
    expect(grossUpPiecewiseLinear(1000, 0, 0.5, 1000, 0.25)).toBe(0);

    // Zero gain ratio or zero tax rate => gross equals targetNet (clamped to maxGross)
    expect(grossUpPiecewiseLinear(3000, 10000, 0, 0, 0.26)).toBe(3000);
    expect(grossUpPiecewiseLinear(3000, 10000, 0.5, 0, 0)).toBe(3000);

    // Gain fully covered by tax-free allowance => gross equals targetNet
    expect(grossUpPiecewiseLinear(2000, 10000, 0.4, 1000, 0.26375)).toBe(2000);

    // Partial allowance => exact inversion of net(G) = G - max(0, G*k - allow)*r
    const target = 10000;
    const k = 0.35;
    const allow = 1000;
    const r = 0.26375;
    const g = grossUpPiecewiseLinear(target, 50000, k, allow, r);
    const net = g - Math.max(0, g * k - allow) * r;
    expect(net).toBeCloseTo(target, 8);

    // Clamping to maxGross and degenerate 1 - k * r <= 0
    expect(grossUpPiecewiseLinear(10000, 8000, 0.5, 0, 0.3)).toBe(8000);
    expect(grossUpPiecewiseLinear(5000, 8000, 1, 0, 1)).toBe(8000);
  });

  it('handles edge cases and nonlinear progressive functions in grossUpBisection', () => {
    expect(grossUpBisection(0, 10000, (g) => g)).toBe(0);
    expect(grossUpBisection(1000, 0, (g) => g)).toBe(0);

    // Even withdrawing maxGross cannot satisfy targetNet
    expect(grossUpBisection(10000, 5000, (g) => g * 0.8)).toBe(5000);

    // Zero-tax fast path
    expect(grossUpBisection(2000, 10000, (g) => g)).toBe(2000);

    // Progressive tax inversion
    const netFn = (g: number) => {
      const taxable = Math.max(0, g - 1000);
      const tax = Math.min(taxable, 10000) * 0.2 + Math.max(0, taxable - 10000) * 0.4;
      return g - tax;
    };
    const gross = grossUpBisection(15000, 100000, netFn);
    expect(netFn(gross)).toBeCloseTo(15000, 3);
  });
});
