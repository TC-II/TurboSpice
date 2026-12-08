// Cuántos motores corren a la vez las corridas de un .step (#59): se elige en Configuración y se
// guarda en el navegador. 0 = automático (los núcleos menos uno, hasta 4).
import { useEffect, useState } from 'react';

const KEY = 'turbospice.engineWorkers';
const EVENT = 'turbospice-engineworkers';
/** tope: cada motor tiene su propia memoria (decenas de MB) */
export const MAX_WORKERS = 8;

export function cores(): number {
  const n = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** lo elegido: 0 (automático) o 1…MAX_WORKERS */
export function workerPref(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isInteger(v) && v >= 0 && v <= MAX_WORKERS ? v : 0;
  } catch {
    return 0;
  }
}

/** motores que se usan de verdad */
export function workerCount(pref = workerPref()): number {
  return pref > 0 ? pref : Math.max(1, Math.min(4, cores() - 1));
}

export function setWorkerPref(n: number) {
  try {
    localStorage.setItem(KEY, String(n));
  } catch {
    // sin almacenamiento: vale sólo para esta sesión
  }
  current = n;
  window.dispatchEvent(new Event(EVENT));
}
let current: number | undefined;

export function useWorkerPref(): number {
  const [n, setN] = useState(() => current ?? workerPref());
  useEffect(() => {
    const on = () => setN(current ?? workerPref());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return n;
}
