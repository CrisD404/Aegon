import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { create } from 'zustand';
import { ViewportPortal, useStore, type Node } from '@xyflow/react';
import { Link2Off, Trash2 } from 'lucide-react';
import {
  NOTE_MAX_WIDTH,
  NOTE_MIN_WIDTH,
  NOTE_TONES,
  NOTE_WIDTH,
  nextNoteId,
  noteAnchorAt,
  noteAt,
  noteSize,
  sizeOf,
  type Id,
  type Model,
  type NoteTone,
  type View,
  type ViewNote,
} from '@aegon/core';
import { useUi } from '../store/ui.ts';
import { useWorkspace } from '../store/workspace.ts';
import { RichText } from '../ui/RichText.tsx';
import { absoluteRects } from './derive.ts';
import type { Rect } from './edges/geometry.ts';

const TONE_LABEL: Record<NoteTone, string> = { neutral: 'Gris', accent: 'Azul', ok: 'Verde', warn: 'Ámbar', danger: 'Rojo', violet: 'Violeta' };

/** Los marcos alojan cosas: una nota adentro es de ese marco. El resto de los elementos la llevan al lado. */
const isFrame = (model: Model, view: View, id: Id): boolean => {
  const el = model.elements[id];
  return !!el && (el.kind === 'node' || el.kind === 'group' || (view.expanded ?? []).includes(id));
};

/** La nota que se está escribiendo (`lienzo/nota`); recién creada, arranca así. */
const useNoteEdit = create<{ editing: string | null; set: (key: string | null) => void }>((set) => ({ editing: null, set: (editing) => set({ editing }) }));

const dispatch = (view: Id, id: Id, note: ViewNote | null, label: string, coalesce?: string) =>
  useWorkspace.getState().dispatch({ type: 'view.note', view, id, note }, { label, ...(coalesce ? { coalesce } : {}) });

/**
 * Nota nueva en un punto del lienzo, lista para escribir. Sobre un marco (un nodo de despliegue, un
 * grupo, un elemento abierto) queda adentro, anclada a él; sobre cualquier otro elemento va al
 * lado, unida por una línea; en el fondo, suelta.
 */
export function addNoteAt(view: View, at: { x: number; y: number }, element: Id | null) {
  const model = useWorkspace.getState().model;
  const id = nextNoteId(view);
  const target = element && view.nodes[element] ? element : noteAnchorAt(model, view, at);
  let note: ViewNote = { x: Math.round(at.x), y: Math.round(at.y), text: 'Nota' };
  if (target) {
    const layout = view.nodes[target]!;
    const beside = isFrame(model, view, target) ? at : { x: layout.x + sizeOf(model.elements[target]!, layout).w + 32, y: layout.y };
    note = noteAt(view, note, beside, target);
  }
  if (!dispatch(view.id, id, note, 'Agregar nota')) return;
  useUi.getState().select([]);
  useNoteEdit.getState().set(`${view.id}/${id}`);
}

/** Punto del borde de `r` más cercano a `p`. */
const clampTo = (r: Rect, p: { x: number; y: number }) => ({ x: Math.min(Math.max(p.x, r.x), r.x + r.w), y: Math.min(Math.max(p.y, r.y), r.y + r.h) });

/** Línea entre una nota y el elemento al que se refiere: del borde de una al borde del otro. */
function leader(note: Rect, target: Rect): { x1: number; y1: number; x2: number; y2: number } | null {
  const apart = note.x > target.x + target.w || target.x > note.x + note.w || note.y > target.y + target.h || target.y > note.y + note.h;
  if (!apart) return null;
  // Cada punta mira al otro: si se solapan en un eje, la línea sale derecha por el medio del tramo común.
  const mid = (a0: number, a1: number, b0: number, b1: number) => (Math.max(a0, b0) <= Math.min(a1, b1) ? (Math.max(a0, b0) + Math.min(a1, b1)) / 2 : undefined);
  const cx = mid(note.x, note.x + note.w, target.x, target.x + target.w);
  const cy = mid(note.y, note.y + note.h, target.y, target.y + target.h);
  const from = clampTo(note, { x: cx ?? target.x + target.w / 2, y: cy ?? target.y + target.h / 2 });
  const to = clampTo(target, { x: cx ?? from.x, y: cy ?? from.y });
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
}

/**
 * Notas del lienzo: textos siempre a la vista, que también salen en la exportación. Se arrastran,
 * se escriben con doble click y se estiran del borde derecho. Una nota soltada sobre un marco queda
 * anclada a él y se mueve con él.
 */
export function NotesLayer({ model, view, nodes, readOnly }: { model: Model; view: View; nodes: readonly Node[]; readOnly?: boolean }) {
  const notes = view.notes;
  const rects = useMemo(() => (notes ? absoluteRects(nodes.filter((n) => n.type !== 'boundary')) : null), [notes, nodes]);
  const [sizes, setSizes] = useState<ReadonlyMap<Id, { w: number; h: number }>>(new Map());
  const [moving, setMoving] = useState<{ id: Id; x: number; y: number } | null>(null);
  const zoom = useStore((s) => s.transform[2]);
  const editing = useNoteEdit((s) => s.editing);
  if (!notes || !rects) return null;

  const measure = (id: Id, size: { w: number; h: number }) =>
    setSizes((prev) => {
      const old = prev.get(id);
      return old && old.w === size.w && old.h === size.h ? prev : new Map(prev).set(id, size);
    });

  const placed = Object.entries(notes)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, note]) => {
      const anchor = note.element ? rects.get(note.element) : undefined;
      const at = moving?.id === id ? moving : anchor ? { x: anchor.x + note.x, y: anchor.y + note.y } : { x: note.x, y: note.y };
      const size = sizes.get(id) ?? noteSize(note);
      // Al lado de su elemento (no adentro de un marco), una línea dice de quién habla.
      const line = anchor && note.element && !isFrame(model, view, note.element) ? leader({ ...at, ...size }, anchor) : null;
      return { id, note, at, line };
    });

  return (
    <ViewportPortal>
      <svg className="c4-note-leaders" aria-hidden>
        {placed.map(({ id, note, line }) => (line ? <line key={id} className="c4-note-leader" data-tone={note.tone ?? 'neutral'} {...line} /> : null))}
      </svg>
      {placed.map(({ id, note, at }) => (
        <NoteBox
          key={id}
          id={id}
          note={note}
          at={at}
          view={view}
          rects={rects}
          scale={1 / zoom}
          readOnly={!!readOnly}
          editing={!readOnly && editing === `${view.id}/${id}`}
          anchorName={note.element ? model.elements[note.element]?.name : undefined}
          onMeasure={measure}
          onMove={(p) => setMoving(p ? { id, ...p } : null)}
        />
      ))}
    </ViewportPortal>
  );
}

function NoteBox({
  id,
  note,
  at,
  view,
  rects,
  scale,
  readOnly,
  editing,
  anchorName,
  onMeasure,
  onMove,
}: {
  id: Id;
  note: ViewNote;
  at: { x: number; y: number };
  view: View;
  rects: ReadonlyMap<string, Rect>;
  scale: number;
  readOnly: boolean;
  editing: boolean;
  anchorName?: string;
  onMeasure: (id: Id, size: { w: number; h: number }) => void;
  onMove: (at: { x: number; y: number } | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ sx: number; sy: number; x: number; y: number; moved: boolean; last: { x: number; y: number } } | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  const w = width ?? note.w ?? NOTE_WIDTH;
  const key = `${view.id}/${id}`;
  const setEditing = (on: boolean) => useNoteEdit.getState().set(on ? key : null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const report = () => onMeasure(id, { w: el.offsetWidth, h: el.offsetHeight });
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
    // `onMeasure` cambia en cada render de la capa; lo que importa es el nodo medido.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const save = (next: ViewNote | null, label: string, coalesce?: string) => dispatch(view.id, id, next, label, coalesce);

  // ── Mover ────────────────────────────────────────────────────────────────────
  const down = (e: ReactPointerEvent) => {
    if (readOnly || editing || e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { sx: e.clientX, sy: e.clientY, x: at.x, y: at.y, moved: false, last: at };
    useUi.getState().select([]);
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    d.moved = true;
    const snap = useUi.getState().snap && !e.shiftKey ? 8 : 1;
    d.last = { x: Math.round((d.x + (e.clientX - d.sx) * scale) / snap) * snap, y: Math.round((d.y + (e.clientY - d.sy) * scale) / snap) * snap };
    onMove(d.last);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    const model = useWorkspace.getState().model;
    // Soltada sobre un elemento, es de él. Al lado del suyo (que no es un marco), sigue siendo suya.
    const over = noteAnchorAt(model, view, d.last, rects);
    const keep = note.element && view.nodes[note.element] && !isFrame(model, view, note.element) ? note.element : undefined;
    save(noteAt(view, note, d.last, over ?? keep), 'Mover nota');
    onMove(null);
  };

  // ── Estirar ──────────────────────────────────────────────────────────────────
  const grip = useRef<{ sx: number; w: number } | null>(null);
  const gripDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    grip.current = { sx: e.clientX, w };
  };
  const gripMove = (e: ReactPointerEvent) => {
    const g = grip.current;
    if (g) setWidth(Math.round(Math.min(NOTE_MAX_WIDTH, Math.max(NOTE_MIN_WIDTH, g.w + (e.clientX - g.sx) * scale))));
  };
  const gripUp = () => {
    if (grip.current && width !== null && width !== (note.w ?? NOTE_WIDTH)) save({ ...note, w: width }, 'Cambiar el ancho de la nota');
    grip.current = null;
    setWidth(null);
  };

  const onKey = (e: ReactKeyboardEvent) => {
    if (readOnly || editing || e.target !== e.currentTarget) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      save(null, 'Eliminar nota');
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      e.stopPropagation();
      setEditing(true);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      (e.currentTarget as HTMLElement).blur();
    }
  };

  return (
    <div
      ref={box}
      className="c4-note nodrag nopan"
      data-tone={note.tone ?? 'neutral'}
      data-editing={editing || undefined}
      data-readonly={readOnly || undefined}
      data-testid={`note-${id}`}
      style={{ left: at.x, top: at.y, width: w }}
      tabIndex={readOnly ? undefined : 0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!readOnly) setEditing(true);
      }}
      onContextMenu={(e) => {
        // El menú del lienzo habla de elementos y relaciones: acá no aplica.
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={onKey}
    >
      {editing ? (
        <NoteEditor
          text={note.text}
          onDone={(text) => {
            setEditing(false);
            if (!text) save(null, 'Eliminar nota');
            else if (text !== note.text) save({ ...note, text }, 'Editar nota');
          }}
        />
      ) : (
        <RichText text={note.text} className="c4-note__text" />
      )}
      {readOnly ? null : (
        <>
          <div className="c4-note__bar" style={{ transform: `scale(${Math.min(1.35, Math.max(1, scale))})` }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            {NOTE_TONES.map((tone) => (
              <button
                key={tone}
                type="button"
                className="c4-note__tone"
                data-tone={tone}
                aria-pressed={(note.tone ?? 'neutral') === tone}
                aria-label={`Color ${TONE_LABEL[tone].toLowerCase()}`}
                title={TONE_LABEL[tone]}
                onClick={() => {
                  const { tone: _tone, ...rest } = note;
                  save(tone === 'neutral' ? rest : { ...rest, tone }, 'Color de la nota');
                }}
                data-testid={`note-tone-${tone}`}
              />
            ))}
            <span className="c4-note__sep" />
            {note.element && view.nodes[note.element] ? (
              <button type="button" className="c4-note__act" title={`Soltar de «${anchorName ?? note.element}»: deja de moverse con él`} aria-label="Soltar la nota de su elemento" onClick={() => save(noteAt(view, note, at, undefined), 'Soltar nota')} data-testid="note-detach">
                <Link2Off size={13} />
              </button>
            ) : null}
            <button type="button" className="c4-note__act" data-danger title="Eliminar nota (Supr)" aria-label="Eliminar nota" onClick={() => save(null, 'Eliminar nota')} data-testid="note-remove">
              <Trash2 size={13} />
            </button>
          </div>
          <div className="c4-note__grip" onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp} onDoubleClick={(e) => e.stopPropagation()} aria-hidden />
        </>
      )}
    </div>
  );
}

/** El texto de la nota mientras se escribe: crece con lo que se tipea; Esc o un click afuera lo guarda. */
function NoteEditor({ text, onDone }: { text: string; onDone: (text: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(text);
  const done = useRef(false);
  const finish = (next: string) => {
    if (done.current) return;
    done.current = true;
    onDone(next.trim());
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, []);
  return (
    <textarea
      ref={ref}
      className="c4-note__input nowheel"
      value={value}
      rows={1}
      spellCheck={false}
      placeholder="Escribí la nota…"
      aria-label="Texto de la nota"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          finish(value);
        }
      }}
      data-testid="note-input"
    />
  );
}
