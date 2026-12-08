// Una corrida del testbench: arma la netlist (con la síntesis de Verilog y sus variantes), la
// simula en ngspice (otra vez sin las corrientes de los pines si la matriz quedó singular) y suma
// a los resultados lo que se calcula después: barridos, Bode del .pz, .meas y gráficos x-y
import type { AscDoc } from '../asc/model.ts';
import { mergeRuns, type EngineClient, type SimOutcome } from '../engine/client.ts';
import { workerCount } from '../engine/parallel.ts';
import { streamPlan } from '../engine/ngspice.ts';
import { t } from '../i18n/i18n.ts';
import type { Library } from '../library/library.ts';
import { prefetchLtspice, type LtspiceIndex } from '../library/ltspiceLib.ts';
import { withOpHold } from '../netlist/digital.ts';
import { parallelStepRuns, splitStepRuns } from '../netlist/step.ts';
import { withStartupRamp } from '../netlist/tongspice.ts';
import { lineOf } from '../project/project.ts';
import { biasCommand, biasParams, type Bias } from '../sim/bias.ts';
import { measuredSizeProblem, simLimits } from '../sim/estimate.ts';
import { blockResultsFromLog, measSweepPlot, measureResults, xyPlotsFromLog } from '../sim/measResults.ts';
import { buildSimulation, netVector, type BuiltSimulation, type Variants } from '../sim/schematicSim.ts';
import { setupHoldProblems } from '../sim/setupHold.ts';
import { analysisProblem, isEventAlternationLine, isSingularLine, isTimestepTooSmallLine, missingSources, pzLogErrors } from '../sim/simList.ts';
import { pzBodePlots } from '../waveform/pz.ts';
import { stepLabels, stepSweepPlots } from '../waveform/series.ts';

export interface RunOptions {
  doc: AscDoc;
  /** el .asc exacto que se simula (el del historial) */
  simAsc: string;
  lib: Library;
  ltIndex: LtspiceIndex | undefined;
  engine: EngineClient;
  /** «seguir igual» con un transitorio que no entraba, hasta llenar la memoria */
  unlimited: boolean;
  ascName(): string;
  /** las expresiones graficadas: se guardan los parámetros de dispositivo que usen (#202) */
  allTraces(): string[];
  /** sintetiza los módulos Verilog que cambiaron (#209) */
  synthStale(): Promise<void>;
  withVariants: Variants;
  /** llegó el punto de operación de la corrida */
  onBias(built: BuiltSimulation, bias: Bias): void;
  /** se va a simular algo con muchos puntos: el aviso, mientras se espera */
  onSlow?(text: string): void;
}

export async function runTestbench({ doc, simAsc, lib, ltIndex, engine, unlimited, ascName, allTraces, synthStale, withVariants, onBias, onSlow }: RunOptions) {
  if (ltIndex) await prefetchLtspice(doc, lib, ltIndex);
  // los módulos Verilog que cambiaron se sintetizan antes (#209)
  await synthStale();
  const prepare = async (pinCurrents: boolean) => {
    // (las instancias con otro parameter usan su propia síntesis)
    return buildSimulation(doc, lib, ascName(), allTraces(), { pinCurrents, variants: withVariants });
  };
  let built = await prepare(true);
  // lo que no entra en memoria no llega a ngspice: sólo el error, en Problemas (#58)
  // un componente sin valor tampoco se simula (#256): el error va a Problemas con el link
  // un análisis incompleto (sin fuente, nodo o valor) tampoco: ngspice sólo diría "Error on line N"
  const incomplete = analysisProblem(lineOf(simAsc) ?? '');
  // la fuente de un .dc/.noise/.tf que no existe (también cuenta lo que se escribió como línea de la netlist)
  const inNetlist = [...built.netlist.matchAll(/^\s*([^\s.*+;][^\s]*)\s/gm)].map((m) => m[1]);
  const noSource = missingSources(lineOf(simAsc) ?? '', [...built.ng.names.values(), ...built.lt.elements.map((e) => e.name), ...inNetlist]);
  const blocking = [
    ...built.tooBig.map((p) => p.text),
    ...built.ng.missingValues.map((name) => t('{name} has no value assigned', { name })),
    ...built.ng.duplicateNames.map((name) => t('{name} is the name of more than one component: rename one of them', { name })),
    ...built.ng.invalidNames.map((name) => t('"{name}" is not a valid component name: it can\'t contain spaces, parentheses, ";", "," or "="', { name })),
    ...(incomplete ? [incomplete] : []),
    ...noSource.map((name) => t("The source {name} doesn't exist in the circuit", { name })),
  ];
  // (un transitorio que al ritmo que va no entra en memoria se corta mientras simula)
  // (punto a punto los datos no se duplican en el motor: entra más, ver simLimits)
  const once = (b: BuiltSimulation, netlist: string) => {
    const lim = simLimits(!!streamPlan(netlist));
    return engine.simulate(netlist, b.files, {
      bias: biasParams(b),
      biasCommand: biasCommand(netlist).cmd,
      digital: b.digitalSaves,
      maxBytes: unlimited ? lim.full : lim.max,
      project: !unlimited,
    });
  };
  const run = async (b: BuiltSimulation): Promise<SimOutcome> => {
    // con Icarus (d_cosim) un .step va corrida por corrida, cada una en un motor nuevo: libvvp no se
    // inicializa dos veces (#366). Los plots se renumeran como los del .step de ngspice (tran1, tran2…)
    const icarus = [b.netlist, ...Object.values(b.files)].some((f) => typeof f === 'string' && /ivlng\.so/i.test(f));
    if (icarus) {
      const parts = splitStepRuns(b.netlist);
      if (!parts || parts.length < 2) return once(b, b.netlist);
      const done: SimOutcome[] = [];
      for (const part of parts) {
        const r = await once(b, part);
        done.push(r);
        if (r.result.aborted) break;
      }
      return mergeRuns(done);
    }
    // un .step sin comandos propios en el bucle se reparte entre varios motores (#59); «seguir
    // igual» (hasta llenar la memoria) va en uno solo
    const workers = unlimited ? 1 : workerCount();
    const parts = workers > 1 ? parallelStepRuns(b.netlist) : null;
    if (!parts) return once(b, b.netlist);
    // (cada motor tiene su memoria: el límite de lo que se guarda se reparte entre los que corren a la vez)
    const k = Math.min(workers, parts.length);
    const lim = simLimits(!!streamPlan(b.netlist));
    const t0 = performance.now();
    const outs = await engine.simulateMany(parts, b.files, { digital: b.digitalSaves, maxBytes: Math.floor(lim.max / k), project: true }, k);
    // (el tiempo es el de reloj, no la suma de lo que tardó cada corrida)
    return { ...mergeRuns(outs), ms: performance.now() - t0 };
  };
  if (!blocking.length && built.slow.length) onSlow?.(built.slow[0].text);
  let { result, ms } = blocking.length ? { result: { plots: [], log: blocking, errors: blocking, aborted: false }, ms: 0 } : await run(built);
  // las fuentes de 0 V de los pines de los subcircuitos pueden dejar la matriz singular (un
  // modelo que une dos pines por dentro, en redes que afuera une una fuente): otra vez sin ellas
  if (!blocking.length && !result.aborted && [...result.errors, ...result.log].some(isSingularLine)) {
    const plain = await prepare(false);
    if (plain.netlist !== built.netlist) {
      const again = await run(plain);
      if (!again.result.errors.some(isSingularLine)) {
        built = plain;
        ({ result, ms } = again);
        built.warnings.push(t('Simulated without the subcircuit pin currents (Ix): with them the matrix was singular'));
      }
    }
  }
  // un oscilador con flip-flops o Schmitt de LTspice (el VCO del CD4046B) no tiene punto de
  // operación: otra vez con los flip-flops quietos en t=0, como hace LTspice (ver digital.ts)
  const held = !blocking.length && !result.aborted && result.errors.length && result.log.some(isEventAlternationLine) ? withOpHold(built.netlist) : null;
  if (held) {
    let again = await run({ ...built, netlist: held });
    let netlist = held;
    let warning = t('Simulated with the LTspice flip-flops held at t=0: without that the operating point did not converge (an oscillator)');
    // el punto de operación con los flip-flops quietos puede quedar lejos de la oscilación (el VCO
    // del CD4046B a 10 V: un extremo del capacitor en 0) y el primer paso no converge: otra vez
    // arrancando de 0, con las fuentes en rampa como .tran … startup
    const ramped = !again.result.aborted && again.result.log.some(isTimestepTooSmallLine) ? withStartupRamp(held) : null;
    if (ramped) {
      const third = await run({ ...built, netlist: ramped });
      if (!third.result.log.some(isTimestepTooSmallLine)) {
        again = third;
        netlist = ramped;
        warning = t('Simulated with the LTspice flip-flops held at t=0 and the DC sources ramped up in 20 µs (as with startup): otherwise the oscillator did not start');
      }
    }
    if (!again.result.log.some(isEventAlternationLine)) {
      built = { ...built, netlist };
      ({ result, ms } = again);
      built.warnings.push(warning);
    }
  }
  // cortado porque no iba a entrar: cuánto iba a guardar y qué hacer; los plots traen lo simulado
  if (result.sizeStop) {
    // (cuántas señales o cuánto del final entran: con el límite de una corrida normal, no el de «seguir igual»)
    const big = measuredSizeProblem(lineOf(simAsc) ?? '.tran', result.sizeStop, simLimits(!!streamPlan(built.netlist)).max);
    built.tooBig = [...built.tooBig, big];
    result.errors = [big.text];
  }
  // los errores de un .pz que ngspice deja sólo en el log ("Input is shorted"), explicados
  const pzErrs = pzLogErrors(result.log).filter((e) => !result.errors.includes(e));
  if (pzErrs.length) result.errors.unshift(...pzErrs);
  if (result.bias) onBias(built, result.bias);
  // setup y hold de los flip-flops que los declaran (SYMATTR SetupHold), en el transitorio
  const tran = result.plots.find((p) => /^tran/i.test(p.name));
  const time = tran?.vectors.find((v) => v.name === 'time')?.real;
  if (tran && time)
    built.warnings.push(
      ...setupHoldProblems(built.lt.elements, (net) => {
        const v = tran.vectors.find((x) => x.name.toLowerCase() === netVector(net));
        return v ? { x: v.x ?? time, y: v.real, digital: !!v.x } : null;
      }),
    );
  result.plots.push(...stepSweepPlots(result.plots, built.ng.steps));
  // .pz sin otro análisis en frecuencia: su Bode normalizado, con el mapa al lado (#343)
  result.plots.push(...pzBodePlots(result.plots));
  // .meas: se evalúan sobre los resultados de cada corrida
  const cardMeas = measureResults(built, result.plots, stepLabels(result.plots, built.ng.steps));
  const mp = cardMeas && measSweepPlot(cardMeas, built);
  if (mp) result.plots.push(mp);
  // gráficos x-y de un programa de bloques, y sus listas y tabla (#179)
  const blk = built.ng.blocks ? blockResultsFromLog(result.log) : { table: null, plots: [] };
  const xy = [...xyPlotsFromLog(result.log, built.ng.xyPlots), ...blk.plots];
  result.plots.push(...xy);
  const meas = cardMeas ?? blk.table;
  return { built, result, ms, meas, blk, xy };
}
