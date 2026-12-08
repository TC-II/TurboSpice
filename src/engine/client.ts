// API del motor para la UI: promesas sobre el Worker de ngspice.
import { OUT_OF_MEMORY, OUT_OF_MEMORY_RE, type SimResult, type SimulateOptions } from './ngspice.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';
import { t } from '../i18n/i18n.ts';

export interface SimOutcome {
  result: SimResult;
  ms: number;
}

interface Pending {
  resolve: (v: SimOutcome | void) => void;
  reject: (e: Error) => void;
  /** es una simulación (si falla, el Worker se reemplaza) */
  sim: boolean;
}

type Req = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

/** "can't allocate…" (ngspice) o "Cannot enlarge memory" (Emscripten) → un mensaje claro */
const friendly = (msg: string) => (OUT_OF_MEMORY_RE.test(msg) ? OUT_OF_MEMORY : msg);

export class EngineClient {
  onStatus?: (status: string, percent: number) => void;

  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private readyP!: Promise<void>;
  /** motores de más para repartir las corridas de un .step (#59): se crean al usarlos */
  private helpers: EngineClient[] = [];

  /**
   * @param autoStart levantar el Worker ya; si no, con start() o al primer uso (la app lo
   * arranca cuando llegó la librería: si no, los 2 MB del motor le compiten la red, #190)
   */
  constructor(autoStart = true) {
    if (autoStart) this.spawn();
  }

  /** la carga del Worker falló (sin red, wasm dañado): el próximo uso lo vuelve a intentar */
  private failed = false;

  /** Motor cargado (lo arranca si todavía no) */
  get ready(): Promise<void> {
    if (this.failed) this.restart();
    this.start();
    return this.readyP;
  }

  start(): void {
    if (!this.worker) this.spawn();
  }

  private spawn(): void {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'status') return this.onStatus?.(msg.status, msg.percent);
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.type === 'error') {
        p.reject(new Error(friendly(msg.message)));
        if (p.sim) this.restart();
      } else if (msg.type === 'result') {
        p.resolve({ result: msg.result, ms: msg.ms });
        // ngspice "cannot recover": se descarta el Worker entero (y su memoria) para la próxima
        if (msg.result.aborted) this.restart();
      } else p.resolve();
    };
    this.worker.onerror = (ev) => {
      const err = new Error(friendly(ev.message || t('Error in the engine Worker')));
      const sim = [...this.pending.values()].some((p) => p.sim);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      // (el Worker se cae, p. ej., si el navegador le niega memoria): uno nuevo para la próxima
      if (sim) this.restart();
    };
    this.failed = false;
    const ready = this.request({ type: 'init' }) as Promise<void>;
    // (rechazada sin nadie esperándola no debe quedar como "unhandled rejection")
    ready.catch(() => {
      if (this.readyP === ready) this.failed = true;
    });
    this.readyP = ready;
  }

  private request(req: Req): Promise<SimOutcome | void> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, sim: req.type === 'simulate' });
      this.worker!.postMessage({ ...req, id } as WorkerRequest);
    });
  }

  async simulate(netlist: string, files?: Record<string, string | Uint8Array>, opts?: SimulateOptions): Promise<SimOutcome> {
    await this.ready;
    return this.request({ type: 'simulate', netlist, files, opts }) as Promise<SimOutcome>;
  }

  /**
   * Varias netlists independientes (las corridas de un .step, #59), repartidas en cola entre este
   * motor y `workers − 1` más. Los resultados vuelven en el orden de `netlists`; si una corrida
   * aborta, no se reparten más (y vuelven sólo las anteriores a ella).
   */
  async simulateMany(netlists: string[], files: Record<string, string | Uint8Array> | undefined, opts: SimulateOptions | undefined, workers: number): Promise<SimOutcome[]> {
    const k = Math.max(1, Math.min(workers, netlists.length));
    while (this.helpers.length < k - 1) this.helpers.push(new EngineClient(false));
    const engines: EngineClient[] = [this, ...this.helpers.slice(0, k - 1)];
    const out: (SimOutcome | undefined)[] = new Array(netlists.length);
    // progreso de conjunto: corridas terminadas más lo que va de cada una en curso
    const onStatus = this.onStatus;
    const partial = new Map<EngineClient, number>();
    let done = 0;
    const report = (status: string) => {
      const now = [...partial.values()].reduce((a, b) => a + b, 0);
      onStatus?.(t('run {i} of {n}', { i: Math.min(done + partial.size, netlists.length), n: netlists.length }) + (status ? ` · ${status}` : ''), ((done * 100 + now) / netlists.length));
    };
    let next = 0;
    let stop = false;
    const loop = async (e: EngineClient) => {
      e.onStatus = (status, percent) => {
        partial.set(e, percent);
        report(status);
      };
      while (!stop && next < netlists.length) {
        const i = next++;
        partial.set(e, 0);
        const r = await e.simulate(netlists[i], files, opts);
        partial.delete(e);
        done++;
        out[i] = r;
        if (r.result.aborted) stop = true;
        report('');
      }
    };
    try {
      await Promise.all(engines.map(loop));
    } catch (err) {
      // una corrida falló: las otras no sirven y siguen ocupando sus motores
      for (const h of this.helpers) h.dispose();
      throw err;
    } finally {
      this.onStatus = onStatus;
      for (const h of this.helpers) h.onStatus = undefined;
    }
    const firstAbort = out.findIndex((r) => r?.result.aborted);
    return (firstAbort < 0 ? out : out.slice(0, firstAbort + 1)).filter((r): r is SimOutcome => !!r);
  }

  /** Corta la simulación en curso: termina el Worker y levanta uno nuevo. */
  abort(): void {
    for (const h of this.helpers) h.dispose();
    this.restart(t('Simulation aborted'));
  }

  /**
   * Termina el Worker sin levantar otro (al desmontar la app): lo pendiente se rechaza y un
   * start() posterior lo vuelve a crear.
   */
  dispose(): void {
    for (const h of this.helpers) h.dispose();
    this.worker?.terminate();
    this.worker = null;
    const orphans = [...this.pending.values()];
    this.pending.clear();
    for (const p of orphans) p.reject(new Error(t('Simulation aborted')));
    // (readyP queda resuelta o rechazada: el próximo start() crea la suya)
  }

  /**
   * Worker nuevo (tras un error fatal de ngspice o una caída del Worker). Lo que todavía esperaba
   * al Worker viejo no va a llegar nunca: se rechaza.
   */
  private restart(reason = t('Error in the engine Worker')): void {
    this.worker?.terminate();
    const orphans = [...this.pending.values()];
    this.pending.clear();
    for (const p of orphans) p.reject(new Error(reason));
    this.spawn();
  }
}

/**
 * Las corridas de un .step simuladas por separado, juntas como si fueran una sola simulación: los
 * plots renumerados como los del .step de ngspice (tran1, tran2…), el log seguido y los errores
 * sin repetir.
 */
export function mergeRuns(parts: SimOutcome[]): SimOutcome {
  const merged: SimResult = { plots: [], log: [], errors: [], aborted: false };
  const count = new Map<string, number>();
  let ms = 0;
  for (const r of parts) {
    ms += r.ms;
    for (const p of r.result.plots) {
      const m = /^([a-z]+)\d+$/i.exec(p.name);
      const n = m ? (count.get(m[1]) ?? 0) + 1 : 0;
      if (m) count.set(m[1], n);
      merged.plots.push(m ? { ...p, name: `${m[1]}${n}` } : p);
    }
    merged.log.push(...r.result.log);
    merged.errors.push(...r.result.errors.filter((e) => !merged.errors.includes(e)));
    merged.sizeStop ??= r.result.sizeStop;
    if (r.result.aborted) {
      merged.aborted = true;
      break;
    }
  }
  return { result: merged, ms };
}
