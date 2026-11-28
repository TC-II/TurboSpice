// Los arcos de los símbolos lógicos van en el sentido de LTspice (primero el inicio, después el
// final, antihorario): leído al revés, el cuerpo de una AND u OR se dibuja hacia afuera, lejos de sus
// pines. Cada arco tiene que quedar dentro de la caja de los pines, las demás figuras y los extremos
// de los arcos (que son los mismos en los dos sentidos: el invertido da la vuelta por el otro lado).
import { describe, expect, it } from 'vitest';
import { buildBundle } from '../../scripts/build-library.mjs';
import { Library } from '../../src/library/library.ts';
import { shapeOutline } from '../../src/schematic/shapes.ts';

const lib = new Library(buildBundle());
const DIRS = /^(Digital|DSP|74HC|Logic|Stimuli)\//;
const MARGIN = 8;

describe('arcos de los símbolos lógicos', () => {
  it('no se salen de la caja de los pines, las demás figuras y sus extremos', () => {
    const bad: string[] = [];
    for (const path of lib.symbolPaths().filter((p) => DIRS.test(p))) {
      const def = lib.symbol(path)!;
      const ends = def.shapes
        .filter((s) => s.kind === 'ARC')
        .flatMap(({ coords: c }) => [
          { x: c[4], y: c[5] },
          { x: c[6], y: c[7] },
        ]);
      const pts = [...def.pins, ...ends, ...def.shapes.filter((s) => s.kind !== 'ARC').flatMap(shapeOutline)];
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs) - MARGIN, Math.max(...xs) + MARGIN, Math.min(...ys) - MARGIN, Math.max(...ys) + MARGIN];
      def.shapes.forEach((s, i) => {
        if (s.kind === 'ARC' && shapeOutline(s).some((p) => p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1)) bad.push(`${path} (figura ${i})`);
      });
    }
    expect(bad).toEqual([]);
  });
});
