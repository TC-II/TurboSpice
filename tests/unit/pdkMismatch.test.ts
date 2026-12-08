import { describe, expect, it } from 'vitest';
import { PDK_MISMATCH, pdkChoice } from '../../src/library/pdk.ts';
import { sameRuns } from '../../src/waveform/series.ts';
import type { SimPlot } from '../../src/engine/ngspice.ts';

describe('mismatch de los PDK', () => {
  it('el interruptor de cada PDK', () => {
    expect(PDK_MISMATCH).toEqual({ sky130: 'mc_mm_switch', gf180: 'sw_stat_mismatch' });
  });
  it(';.pdk guarda sólo lo que no es por omisión', () => {
    expect(pdkChoice({ corner: 'tt' })).toBeUndefined();
    expect(pdkChoice({ corner: 'tt', mismatch: false })).toBeUndefined();
    expect(pdkChoice({ corner: 'ff' })).toEqual({ corner: 'ff' });
    expect(pdkChoice({ corner: 'tt', mismatch: true })).toEqual({ mismatch: true });
    expect(pdkChoice({ corner: 'ss', mismatch: true })).toEqual({ corner: 'ss', mismatch: true });
  });
});

describe('sameRuns con un .dc', () => {
  const dc = (name: string, x: number[]): SimPlot => ({ name, vectors: [{ name: 'v-sweep', type: 'voltage', real: Float64Array.from(x) }] }) as unknown as SimPlot;
  it('un .dc con .step se superpone (el Monte Carlo de una curva de transferencia)', () => {
    const plots = [dc('dc1', [0, 1, 2]), dc('dc2', [0, 1, 2]), dc('dc3', [0, 1, 2])];
    expect(sameRuns(plots, plots[0])).toHaveLength(3);
  });
  it('uno anidado (el eje vuelve a empezar) no', () => {
    const plots = [dc('dc1', [0, 1, 0, 1]), dc('dc2', [0, 1, 0, 1])];
    expect(sameRuns(plots, plots[0])).toHaveLength(1);
  });
});
