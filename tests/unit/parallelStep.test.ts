import { describe, expect, it } from 'vitest';
import { mergeRuns, type SimOutcome } from '../../src/engine/client.ts';
import { parallelStepRuns, parseStep, stepPlan, type Step, type StepHooks, type StepPlan } from '../../src/netlist/step.ts';

const net = (hooks?: StepHooks, lines = ['.step param k list 1 2 3']) => {
  const plan = stepPlan(
    lines.map((l) => parseStep(l) as Step),
    (n) => n,
    hooks,
  ) as StepPlan;
  return ['* t', 'R1 a 0 {k}', '.param k=1', '.tran 1u', ...plan.control, '.end'].join('\n');
};

describe('parallelStepRuns (#59: el .step repartido entre motores)', () => {
  it('una netlist por corrida, con su valor', () => {
    const runs = parallelStepRuns(net())!;
    expect(runs.map((r) => /^\.param k=(\S+)$/m.exec(r)?.[1])).toEqual(['1', '2', '3']);
    expect(runs.every((r) => !/foreach|alterparam|reset/.test(r))).toBe(true);
  });

  it('anidados, temperatura, fuentes y modelos', () => {
    expect(parallelStepRuns(net(undefined, ['.step V1 0 1 1', '.step temp 0 50 50', '.step NPN Q(BF) 100 200 100']))).toHaveLength(8);
  });

  it('no reparte lo que puede juntar corridas: comandos en el bucle o después', () => {
    expect(parallelStepRuns(net({ before: [], after: ['let y = v(a)'], final: [] }))).toBeNull();
    expect(parallelStepRuns(net({ before: ['set x = 1'], after: [], final: [] }))).toBeNull();
    expect(parallelStepRuns(net({ before: [], after: [], final: ['plot v(a)'] }))).toBeNull();
  });

  it('cada corrida con su semilla (un Monte Carlo no sortea lo mismo en todas)', () => {
    expect(parallelStepRuns(net(), 100)!.map((r) => /^\.options seed=(\d+)$/m.exec(r)?.[1])).toEqual(['100', '101', '102']);
    // la del usuario, más el número de corrida
    const own = net().replace('.tran 1u', '.options seed=7\n.tran 1u');
    expect(parallelStepRuns(own, 100)!.map((r) => [...r.matchAll(/seed=(\d+)/g)].map((m) => m[1]))).toEqual([['7'], ['8'], ['9']]);
  });

  it('con `setseed N` en el .control (el Estudio), la semilla parte de N: se repite igual', () => {
    const fixed = net().replace('.control', '.control\nsetseed 5');
    expect(parallelStepRuns(fixed, 100)!.map((r) => /^\.options seed=(\d+)$/m.exec(r)?.[1])).toEqual(['5', '6', '7']);
  });

  it('sin .step o con una sola corrida, nada', () => {
    expect(parallelStepRuns('* t\n.tran 1u\n.end')).toBeNull();
    expect(parallelStepRuns(net(undefined, ['.step param k list 5']))).toBeNull();
  });
});

describe('mergeRuns', () => {
  const out = (names: string[], extra: Partial<SimOutcome['result']> = {}): SimOutcome => ({
    ms: 10,
    result: { plots: names.map((name) => ({ name, vectors: [] }) as never), log: [names.join()], errors: ['e'], aborted: false, ...extra },
  });
  it('renumera los plots como un .step de ngspice y no repite errores', () => {
    const m = mergeRuns([out(['tran1']), out(['tran1']), out(['tran1'])]);
    expect(m.result.plots.map((p) => p.name)).toEqual(['tran1', 'tran2', 'tran3']);
    expect(m.result.errors).toEqual(['e']);
    expect(m.ms).toBe(30);
  });
  it('corta en la que abortó', () => {
    const m = mergeRuns([out(['ac1']), out(['ac1'], { aborted: true }), out(['ac1'])]);
    expect(m.result.plots).toHaveLength(2);
    expect(m.result.aborted).toBe(true);
  });
});
