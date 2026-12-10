import type { Model } from '../model/index.ts';
import { sizeOf } from '../ops/commands.ts';
import type { Id, View, ViewNote } from '../schema/index.ts';

/**
 * Notas de un lienzo: un texto siempre a la vista, que también sale en la exportación. Viven en el
 * lienzo (`view.notes`), no en el modelo: dicen algo del diagrama, no de un elemento.
 */

/** Ancho de una nota que no declara el suyo; el alto lo da el texto. */
export const NOTE_WIDTH = 220;
export const NOTE_MIN_WIDTH = 120;
export const NOTE_MAX_WIDTH = 560;

// Medidas de `.c4-note` en el lienzo: Inter 12 px (línea 17), relleno 8/11.
const NOTE_CHAR_W = 6.45;
const NOTE_LINE_H = 17;
const NOTE_PAD_W = 22;
const NOTE_PAD_H = 16;

/** Posición absoluta de una nota: la propia o, si está anclada, relativa a la esquina de su elemento. */
export function notePosition(view: Pick<View, 'nodes'>, note: Pick<ViewNote, 'x' | 'y' | 'element'>): { x: number; y: number } {
  const anchor = note.element ? view.nodes[note.element] : undefined;
  return anchor ? { x: anchor.x + note.x, y: anchor.y + note.y } : { x: note.x, y: note.y };
}

/** Tamaño aproximado de una nota tal como la dibuja el lienzo. */
export function noteSize(note: Pick<ViewNote, 'text' | 'w'>): { w: number; h: number } {
  const w = Math.min(NOTE_MAX_WIDTH, Math.max(NOTE_MIN_WIDTH, note.w ?? NOTE_WIDTH));
  const perLine = Math.max(1, Math.floor((w - NOTE_PAD_W) / NOTE_CHAR_W));
  let lines = 0;
  for (const paragraph of note.text.split('\n')) {
    let current = 0;
    let count = 1;
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = current ? current + 1 + word.length : word.length;
      if (current && next > perLine) {
        count += 1;
        current = word.length;
      } else current = next;
    }
    lines += count;
  }
  return { w, h: Math.ceil(lines * NOTE_LINE_H + NOTE_PAD_H) };
}

/**
 * Elemento sobre el que queda un punto del lienzo: de los ubicados que lo contienen, el más chico
 * (el de más adentro). Una nota soltada ahí queda anclada a él y se mueve con él.
 */
export function noteAnchorAt(model: Model, view: View, point: { x: number; y: number }, rects?: ReadonlyMap<Id, { x: number; y: number; w: number; h: number }>): Id | undefined {
  let best: { id: Id; area: number } | undefined;
  for (const [id, layout] of Object.entries(view.nodes)) {
    const el = model.elements[id];
    if (!el) continue;
    const r = rects?.get(id) ?? { x: layout.x, y: layout.y, ...sizeOf(el, layout) };
    if (point.x < r.x || point.x > r.x + r.w || point.y < r.y || point.y > r.y + r.h) continue;
    const area = r.w * r.h;
    if (!best || area < best.area) best = { id, area };
  }
  return best?.id;
}

/** La misma nota en la posición absoluta `at`, anclada a `element` (o suelta si no hay). */
export function noteAt(view: Pick<View, 'nodes'>, note: ViewNote, at: { x: number; y: number }, element: Id | undefined): ViewNote {
  const anchor = element ? view.nodes[element] : undefined;
  const { element: _element, ...rest } = note;
  return anchor ? { ...rest, element: element!, x: Math.round(at.x - anchor.x), y: Math.round(at.y - anchor.y) } : { ...rest, x: Math.round(at.x), y: Math.round(at.y) };
}

/**
 * El lienzo `next` con las notas que quedaron ancladas a algo que ya no ubica, sueltas en el lugar
 * donde estaban según `before` (el mismo lienzo, cuando todavía ubicaba a ese elemento).
 */
export function withLooseNotes(next: View, before: Pick<View, 'nodes'>): View {
  if (!next.notes || !Object.values(next.notes).some((n) => n.element && !next.nodes[n.element])) return next;
  const notes = Object.fromEntries(
    Object.entries(next.notes).map(([id, note]): [Id, ViewNote] => {
      if (!note.element || next.nodes[note.element]) return [id, note];
      const { element: _element, ...rest } = note;
      const at = notePosition(before, note);
      return [id, { ...rest, x: Math.round(at.x), y: Math.round(at.y) }];
    }),
  );
  return { ...next, notes };
}

/** ID libre para una nota nueva del lienzo: `nota-1`, `nota-2`… */
export function nextNoteId(view: Pick<View, 'notes'>): Id {
  let n = Object.keys(view.notes ?? {}).length + 1;
  while (view.notes?.[`nota-${n}`]) n += 1;
  return `nota-${n}`;
}

/**
 * Lugar para una nota nueva que no dice dónde va: sobre un elemento, adentro y abajo a la izquierda
 * si es un marco, o a su derecha si no; suelta, debajo de todo lo que hay en el lienzo.
 */
export function freeNotePosition(model: Model, view: View, note: Pick<ViewNote, 'text' | 'w'>, element?: Id): { x: number; y: number } {
  const size = noteSize(note);
  const el = element ? model.elements[element] : undefined;
  const layout = element ? view.nodes[element] : undefined;
  if (el && layout) {
    const box = sizeOf(el, layout);
    const frame = el.kind === 'node' || el.kind === 'group';
    return frame ? { x: layout.x + 16, y: layout.y + Math.max(64, box.h - size.h - 16) } : { x: layout.x + box.w + 24, y: layout.y };
  }
  let left = Infinity;
  let bottom = -Infinity;
  for (const [id, l] of Object.entries(view.nodes)) {
    const e = model.elements[id];
    if (!e) continue;
    left = Math.min(left, l.x);
    bottom = Math.max(bottom, l.y + sizeOf(e, l).h);
  }
  for (const other of Object.values(view.notes ?? {})) {
    const at = notePosition(view, other);
    left = Math.min(left, at.x);
    bottom = Math.max(bottom, at.y + noteSize(other).h);
  }
  return Number.isFinite(left) ? { x: left, y: bottom + 32 } : { x: 0, y: 0 };
}
