import { describe, expect, it } from 'vitest';
import { demoModel } from '../demo.ts';
import { copyDeploymentOp } from '../deployment/plan.ts';
import { deepEqual, diffModels, revertChangeOp } from '../diff/index.ts';
import { mergeModels } from '../merge/index.ts';
import type { Model } from '../model/index.ts';
import { OpError, applyOp, applyOps, type Op } from '../ops/index.ts';
import { validateModel } from '../rules/index.ts';
import type { ViewNote } from '../schema/index.ts';
import { sampleModel } from '../test-fixtures.ts';
import { NOTE_WIDTH, freeNotePosition, nextNoteId, noteAnchorAt, noteAt, notePosition, noteSize, withLooseNotes } from './notes.ts';

const VIEW = 'banking-containers';
const note = (fields: Partial<ViewNote> = {}): ViewNote => ({ x: 40, y: 400, text: 'Sin salida a Internet', ...fields });
const setNote = (id: string, value: ViewNote | null): Op => ({ type: 'view.note', view: VIEW, id, note: value });
const run = (model: Model, ...ops: Op[]): Model => applyOps(model, ops).model;

describe('notas de un lienzo', () => {
  it('se ponen, se cambian y se quitan, y cada paso se deshace', () => {
    const base = sampleModel();
    const added = applyOp(base, setNote('nota-1', note({ tone: 'warn', w: 260 })));
    expect(added.model.views[VIEW]!.notes).toEqual({ 'nota-1': { x: 40, y: 400, w: 260, tone: 'warn', text: 'Sin salida a Internet' } });
    expect(deepEqual(applyOp(added.model, added.inverse).model, base)).toBe(true);

    const changed = applyOp(added.model, setNote('nota-1', note({ text: 'Con salida por el proxy' })));
    expect(changed.model.views[VIEW]!.notes!['nota-1']).toEqual({ x: 40, y: 400, text: 'Con salida por el proxy' });
    expect(deepEqual(applyOp(changed.model, changed.inverse).model, added.model)).toBe(true);

    const removed = applyOp(added.model, setNote('nota-1', null));
    // Sin notas, el lienzo no lleva el campo.
    expect('notes' in removed.model.views[VIEW]!).toBe(false);
    expect(deepEqual(applyOp(removed.model, removed.inverse).model, added.model)).toBe(true);
  });

  it('rechaza una nota vacía o anclada a algo que no está en el lienzo', () => {
    const model = sampleModel();
    expect(() => applyOp(model, setNote('nota-1', note({ text: '' })))).toThrow(OpError);
    expect(() => applyOp(model, setNote('nota-1', note({ element: 'customer' })))).toThrow(/no está en el lienzo/);
    expect(() => applyOp(model, setNote('nota 1', note()))).toThrow(OpError);
    expect(() => applyOp(model, setNote('nota-1', note({ tone: 'rosa' as never })))).toThrow(OpError);
  });

  it('anclada a un elemento, su posición es relativa a él', () => {
    const model = run(sampleModel(), setNote('nota-1', note({ element: 'api', x: 240, y: 0 })));
    const view = model.views[VIEW]!;
    expect(notePosition(view, view.notes!['nota-1']!)).toEqual({ x: 560, y: 0 });
    // Al mover el elemento, la nota va con él.
    const moved = run(model, { type: 'view.place', view: VIEW, nodes: { api: { x: 400, y: 80 } } }).views[VIEW]!;
    expect(notePosition(moved, moved.notes!['nota-1']!)).toEqual({ x: 640, y: 80 });
  });

  it('si su elemento sale del lienzo, queda suelta donde estaba (y deshacer la vuelve a anclar)', () => {
    const base = run(sampleModel(), setNote('nota-1', note({ element: 'api', x: 240, y: 10 })), setNote('nota-2', note({ element: 'web', x: 0, y: 120 })));
    const out = applyOp(base, { type: 'view.unplace', view: VIEW, ids: ['api'] });
    expect(out.model.views[VIEW]!.notes).toEqual({ 'nota-1': { x: 560, y: 10, text: 'Sin salida a Internet' }, 'nota-2': { element: 'web', x: 0, y: 120, text: 'Sin salida a Internet' } });
    expect(deepEqual(applyOp(out.model, out.inverse).model, base)).toBe(true);
    // Borrar el elemento del modelo hace lo mismo, y el modelo queda sin avisos por la nota.
    const gone = applyOp(base, { type: 'element.remove', id: 'api' });
    expect(gone.model.views[VIEW]!.notes!['nota-1']).toEqual({ x: 560, y: 10, text: 'Sin salida a Internet' });
    expect(validateModel(gone.model).map((d) => d.code)).not.toContain('note-anchor-missing');
    expect(deepEqual(applyOp(gone.model, gone.inverse).model, base)).toBe(true);
  });

  it('avisa una nota anclada a mano a algo que el lienzo no ubica', () => {
    const model = sampleModel();
    const view = model.views[VIEW]!;
    const broken: Model = { ...model, views: { ...model.views, [VIEW]: { ...view, notes: { 'nota-1': note({ element: 'customer' }) } } } };
    const found = validateModel(broken).filter((d) => d.code === 'note-anchor-missing');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', entity: { type: 'view', id: VIEW } });
    // Y se puede reparar: suelta, donde diga su posición.
    expect(withLooseNotes(broken.views[VIEW]!, view).notes!['nota-1']).toEqual({ x: 40, y: 400, text: 'Sin salida a Internet' });
  });

  it('el tamaño sale del texto y del ancho', () => {
    expect(noteSize({ text: 'Corta' })).toEqual({ w: NOTE_WIDTH, h: 33 });
    const long = noteSize({ text: 'Única entrada de administración: no hay otro camino a la VLAN de gestión.' });
    expect(long.h).toBeGreaterThan(33);
    expect(noteSize({ text: 'Una\nDos\nTres' }).h).toBe(3 * 17 + 16);
    // Más ancha, menos renglones.
    expect(noteSize({ text: 'Única entrada de administración: no hay otro camino a la VLAN de gestión.', w: 480 }).h).toBeLessThan(long.h);
  });

  it('una nota soltada sobre un elemento queda anclada al de más adentro', () => {
    const model = demoModel();
    const view = model.views['datacenter-red-prod']!;
    // Sobre el firewall, que está dentro de la VLAN de gestión, que está dentro del datacenter.
    expect(noteAnchorAt(model, view, { x: 100, y: 170 })).toBe('fw-perimetral');
    expect(noteAnchorAt(model, view, { x: 500, y: 100 })).toBe('vlan-gestion');
    expect(noteAnchorAt(model, view, { x: 20, y: 300 })).toBe('dc-central');
    expect(noteAnchorAt(model, view, { x: -900, y: -900 })).toBeUndefined();
    const anchored = noteAt(view, note(), { x: 500, y: 100 }, 'vlan-gestion');
    expect(anchored).toEqual({ element: 'vlan-gestion', x: 460, y: 20, text: 'Sin salida a Internet' });
    expect(notePosition(view, anchored)).toEqual({ x: 500, y: 100 });
    expect(noteAt(view, anchored, { x: 500, y: 100 }, undefined)).toEqual({ x: 500, y: 100, text: 'Sin salida a Internet' });
  });

  it('una nota nueva busca lugar: adentro de un marco, al lado de un elemento o debajo de todo', () => {
    const model = demoModel();
    const view = model.views['datacenter-red-prod']!;
    expect(nextNoteId(view)).toBe('nota-3');
    expect(nextNoteId({})).toBe('nota-1');
    const inFrame = freeNotePosition(model, view, { text: 'Nota' }, 'vlan-cajeros');
    expect(noteAnchorAt(model, view, inFrame)).toBe('vlan-cajeros');
    const beside = freeNotePosition(model, view, { text: 'Nota' }, 'fw-perimetral');
    expect(beside.x).toBeGreaterThan(view.nodes['fw-perimetral']!.x + 200);
    expect(beside.y).toBe(view.nodes['fw-perimetral']!.y);
    const loose = freeNotePosition(model, view, { text: 'Nota' });
    expect(loose.y).toBeGreaterThan(view.nodes['dc-central']!.y + view.nodes['dc-central']!.h!);
  });

  it('la demo trae una nota dentro de un marco y otra junto a un elemento', () => {
    const model = demoModel();
    const notes = model.views['datacenter-red-prod']!.notes!;
    expect(notes['sin-ruteo']).toMatchObject({ element: 'sonda-monitoreo', tone: 'danger' });
    expect(notes['unica-entrada']).toMatchObject({ element: 'fw-perimetral', tone: 'accent' });
    expect(validateModel(model).filter((d) => d.severity !== 'info')).toEqual([]);
  });

  it('copiar un despliegue a otro ambiente lleva las notas con sus elementos', () => {
    const PROD = 'home-banking-despliegue-prod';
    const base = run(demoModel(), { type: 'view.note', view: PROD, id: 'nota-1', note: { element: 'vpc-prod', x: 20, y: 80, text: 'Sin salida a Internet' } }, { type: 'view.note', view: PROD, id: 'nota-2', note: { x: -300, y: 900, text: 'Borrador' } });
    const result = copyDeploymentOp(base, PROD, 'qa')!;
    const copy = applyOp(base, result.op).model.views[result.viewId]!;
    expect(copy.notes).toEqual({ 'nota-1': { element: 'vpc-qa', x: 20, y: 80, text: 'Sin salida a Internet' }, 'nota-2': { x: -300, y: 900, text: 'Borrador' } });
  });

  it('los cambios de una nota se ven en el diff y se pueden revertir', () => {
    const base = run(sampleModel(), setNote('nota-1', note({ element: 'api', x: 240, y: 10 })));
    for (const op of [setNote('nota-1', note({ text: 'Otra cosa' })), setNote('nota-1', null), setNote('nota-2', note()), { type: 'element.remove', id: 'api' } satisfies Op]) {
      const current = applyOp(base, op).model;
      const changes = diffModels(base, current);
      expect(changes.some((c) => c.entity === 'view' && c.id === VIEW)).toBe(true);
      // Revertir uno puede arrastrar a otros (el elemento repone sus relaciones): se recalcula cada vez.
      let model = current;
      for (let i = 0; i < 20 && diffModels(base, model).length; i += 1) model = applyOp(model, revertChangeOp(base, model, diffModels(base, model)[0]!)!).model;
      expect(diffModels(base, model)).toEqual([]);
    }
  });

  it('al mezclar, una nota cuyo elemento se borró del otro lado queda suelta', () => {
    const base = sampleModel();
    const ours = run(base, setNote('nota-1', note({ element: 'api', x: 240, y: 10 })));
    const theirs = run(base, { type: 'element.remove', id: 'api' });
    const { merged } = mergeModels(base, ours, theirs);
    expect(merged.elements.api).toBeUndefined();
    expect(merged.views[VIEW]!.notes).toEqual({ 'nota-1': { x: 560, y: 10, text: 'Sin salida a Internet' } });
    expect(validateModel(merged).filter((d) => d.severity === 'error')).toEqual([]);
  });
});
