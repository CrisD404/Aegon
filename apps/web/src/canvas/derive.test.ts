import { describe, expect, it } from 'vitest';
import { edgeLabelSize, emptyModel, sizeOf, type Element, type Model, type Relation, type View } from '@aegon/core';
import { demoModel } from '../lib/demo.ts';
import { align, computeGuides, distribute, layeredLayout } from '../lib/geometry.ts';
import {
  absoluteRects,
  deriveBoundary,
  deriveEdges,
  deriveNodes,
  frameTitleRect,
  visualParentOf,
  type RelationFlowEdge,
} from './derive.ts';
import { edgeEnds, floatingEnds, pointOnEdge, segmentCrosses, titleDetour, type Rect } from './edges/geometry.ts';

const none = new Set<string>();

describe('deriveNodes', () => {
  const model = demoModel();
  const landscape = model.views.landscape!;

  it('pone los grupos primero y usa posiciones relativas al grupo', () => {
    const nodes = deriveNodes(model, landscape, none);
    expect(nodes.slice(0, 2).map((n) => n.type)).toEqual(['group', 'group']);
    const hb = nodes.find((n) => n.id === 'home-banking')!;
    expect(hb.parentId).toBe('aws-us-east-1');
    expect(hb.position).toEqual({ x: 40, y: 64 }); // 0 - (-40), 184 - 120
    const abs = absoluteRects(nodes).get('home-banking')!;
    expect({ x: abs.x, y: abs.y }).toEqual({ x: 0, y: 184 });
  });

  it('reutiliza el objeto data si el elemento no cambió (nodos memoizados)', () => {
    const a = deriveNodes(model, landscape, none).find((n) => n.id === 'core-bancario')!;
    const b = deriveNodes(model, landscape, none).find((n) => n.id === 'core-bancario')!;
    expect(a.data).toBe(b.data);
  });

  it('visualParentOf ignora grupos que no están en el lienzo', () => {
    const l2 = model.views['home-banking-containers']!;
    expect(visualParentOf(model, l2, model.elements['home-banking']!)).toBeUndefined();
    expect(visualParentOf(model, landscape, model.elements['core-bancario']!)).toBe('datacenter');
  });
});

describe('deriveEdges', () => {
  const model = demoModel();

  it('en L1 dibuja relaciones implícitas agrupadas entre sistemas', () => {
    const edges = deriveEdges(model, model.views.landscape!, none, none, none);
    const implied = edges.filter((e) => e.data!.implied);
    const hbCore = implied.find((e) => e.source === 'home-banking' && e.target === 'core-bancario')!;
    // cuentas-api → core-bancario y core-client → core-bancario
    expect(hbCore.data!.relations.map((r) => r.id).sort()).toEqual(['core-client--core-bancario', 'cuentas-api--core-bancario']);
    expect(edges.find((e) => e.id === 'operador--core-bancario')!.data!.implied).toBe(false);
  });

  it('anima las dependencias del seleccionado y resalta a quienes dependen de él', () => {
    const edges = deriveEdges(model, model.views['home-banking-containers']!, new Set(['api-gateway']), none, none);
    const flow = (f: string) => edges.filter((e) => e.data!.flow === f).map((e) => e.id).sort();
    expect(flow('out')).toEqual(['api-gateway--cache', 'api-gateway--cuentas-api', 'api-gateway--pagos-api']);
    expect(flow('in')).toEqual(['app-movil--api-gateway', 'web-app--api-gateway']);
  });

  it('dibuja una sola línea por par: implícitas en ambos sentidos se vuelven bidireccionales', () => {
    const base = demoModel();
    const model = {
      ...base,
      relations: { ...base.relations, back: { id: 'back', from: 'core-bancario', to: 'cuentas-api', label: 'Notifica' } },
    };
    const edges = deriveEdges(model, model.views.landscape!, none, none, none);
    const between = edges.filter((e) => [e.source, e.target].sort().join() === 'core-bancario,home-banking');
    expect(between).toHaveLength(1);
    expect(between[0]!.data!.bidirectional).toBe(true);
  });
});

describe('ubicación de etiquetas', () => {
  // Un nodo de despliegue y dos elementos sueltos unidos por una flecha horizontal a la altura `y`.
  function crossing(y: number): { model: Model; view: View } {
    const els: Element[] = [
      { id: 'portal', kind: 'node', name: 'portal.example.com', node: { type: 'server' } },
      { id: 'dns', kind: 'infra', name: 'DNS', infra: { type: 'dns' } },
      { id: 'apim', kind: 'infra', name: 'API Manager', infra: { type: 'gateway' } },
    ];
    const rel: Relation = { id: 'dns--apim', from: 'dns', to: 'apim', label: 'Resuelve el portal' };
    const view: View = {
      id: 'despliegue',
      name: 'Despliegue',
      level: 'deployment',
      nodes: {
        portal: { x: 0, y: 0, w: 600, h: 300 },
        dns: { x: -700, y: y - 40, w: 200, h: 80 },
        apim: { x: 900, y: y - 40, w: 200, h: 80 },
      },
    };
    const model: Model = {
      ...emptyModel('m', 'M'),
      elements: Object.fromEntries(els.map((e) => [e.id, e])),
      relations: { [rel.id]: rel },
      views: { [view.id]: view },
    };
    return { model, view };
  }

  function labelRect(model: Model, view: View, edge: RelationFlowEdge): Rect {
    const rect = (id: string) => ({ x: view.nodes[id]!.x, y: view.nodes[id]!.y, ...sizeOf(model.elements[id]!, view.nodes[id]) });
    const p = pointOnEdge(edge.data!.shape, floatingEnds(rect(edge.source), rect(edge.target)), edge.data!.labelT ?? 0.5)!;
    const size = edgeLabelSize(edge.data!)!;
    return { x: p.x - size.width / 2, y: p.y - size.height / 2, w: size.width, h: size.height };
  }

  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it('ida y vuelta: la etiqueta de cada sentido va del lado de la punta a la que apunta', () => {
    const { model, view } = crossing(500);
    const twoWay: Relation = { ...model.relations['dns--apim']!, direction: 'bidirectional', protocols: ['dns'], back: { label: 'Devuelve el registro', protocols: ['https'] } };
    const [edge] = deriveEdges({ ...model, relations: { [twoWay.id]: twoWay } }, view, none, none, none);
    const [backT, mainT] = edge!.data!.labelTs!;
    expect(backT).toBeLessThan(0.5);
    expect(mainT).toBeGreaterThan(0.5);
    // De un solo sentido sigue con una etiqueta sola, al medio.
    expect(deriveEdges(model, view, none, none, none)[0]!.data!.labelTs).toBeUndefined();
    // En una flecha corta no entran separadas: van apiladas, como una etiqueta común.
    const near: View = { ...view, nodes: { ...view.nodes, apim: { x: -420, y: 460, w: 200, h: 80 } } };
    expect(deriveEdges({ ...model, relations: { [twoWay.id]: twoWay }, views: { [near.id]: near } }, near, none, none, none)[0]!.data!.labelTs).toBeUndefined();
  });

  it('una etiqueta movida a mano queda donde se la dejó, y las demás la esquivan', () => {
    // Dos flechas que se cruzan en el medio: sin tocar nada, una de las dos etiquetas se corre sola.
    const els: Element[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, kind: 'system', name: id.toUpperCase() }));
    const rels: Relation[] = [
      { id: 'a--b', from: 'a', to: 'b', label: 'Primera relación' },
      { id: 'c--d', from: 'c', to: 'd', label: 'Segunda relación' },
    ];
    const box = (x: number, y: number) => ({ x, y, w: 200, h: 80 });
    const view: View = { id: 'v', name: 'V', level: 1, nodes: { a: box(0, 0), b: box(900, 600), c: box(0, 600), d: box(900, 0) } };
    const model: Model = { ...emptyModel('m', 'M'), elements: Object.fromEntries(els.map((e) => [e.id, e])), relations: Object.fromEntries(rels.map((r) => [r.id, r])), views: { v: view } };
    const auto = deriveEdges(model, view, none, none, none);
    expect(auto.find((e) => e.id === 'a--b')!.data!.labelT).toBeUndefined();
    expect(auto.find((e) => e.id === 'c--d')!.data!.labelT).toBeDefined();

    // La segunda se deja a mano justo en el cruce: se queda ahí, y la que se corre es la primera.
    const placed: View = { ...view, edges: { 'c--d': { labelAt: 0.5 } } };
    const edges = deriveEdges({ ...model, views: { v: placed } }, placed, none, none, none);
    const second = edges.find((e) => e.id === 'c--d')!.data!;
    expect(second).toMatchObject({ labelAt: 0.5, labelKey: 'c--d' });
    expect(second.labelT).toBeUndefined();
    expect(edges.find((e) => e.id === 'a--b')!.data!.labelT).toBeDefined();
  });

  it('si la flecha pasa por detrás de un nodo, la etiqueta busca el hueco que queda antes de él', () => {
    // B tapa casi toda la flecha de A a C: el único lugar libre es angosto y está pegado a A.
    const els: Element[] = ['a', 'b', 'c'].map((id) => ({ id, kind: 'system', name: id.toUpperCase() }));
    const rel: Relation = { id: 'a--c', from: 'a', to: 'c', label: 'Llama' };
    const nodes = { a: { x: 0, y: 0, w: 200, h: 80 }, b: { x: 420, y: -40, w: 780, h: 160 }, c: { x: 1300, y: 0, w: 200, h: 80 } };
    const view: View = { id: 'v', name: 'V', level: 1, nodes };
    const model: Model = { ...emptyModel('m', 'M'), elements: Object.fromEntries(els.map((e) => [e.id, e])), relations: { [rel.id]: rel }, views: { v: view } };
    const [edge] = deriveEdges(model, view, none, none, none);
    expect(overlaps(labelRect(model, view, { ...edge!, data: { ...edge!.data!, labelT: 0.2 } }), nodes.b)).toBe(true);
    expect(edge!.data!.labelT).toBeLessThan(0.2);
    for (const node of Object.values(nodes)) expect(overlaps(labelRect(model, view, edge!), node)).toBe(false);

    // Sin ningún hueco queda donde tapa menos, como antes.
    const wall = { x: 210, y: -40, w: 1080, h: 160 };
    const full: View = { ...view, nodes: { ...nodes, b: wall } };
    const [stuck] = deriveEdges({ ...model, views: { v: full } }, full, none, none, none);
    expect(overlaps(labelRect(model, full, stuck!), wall)).toBe(true);
    expect(stuck!.data!.labelT).toBeUndefined();
  });

  it('en la demo, la etiqueta de la web al gateway no queda detrás del balanceador', () => {
    const model = demoModel();
    const view = model.views['home-banking-despliegue-prod']!;
    const edge = deriveEdges(model, view, none, none, none).find((e) => e.source === 'web-app-prod' && e.target === 'api-gateway-prod')!;
    const rect = (id: string) => ({ x: view.nodes[id]!.x, y: view.nodes[id]!.y, ...sizeOf(model.elements[id]!, view.nodes[id]) });
    // La flecha pasa por detrás del balanceador: en el medio y en los pasos largos lo pisa.
    expect(overlaps(labelRect(model, view, { ...edge, data: { ...edge.data!, labelT: 0.2 } }), rect('alb-prod'))).toBe(true);
    for (const id of ['alb-prod', 'web-app-prod', 'api-gateway-prod', 'bastion-prod']) expect(overlaps(labelRect(model, view, edge), rect(id))).toBe(false);
  });

  it('la etiqueta de una flecha implícita se guarda bajo la primera relación que agrupa', () => {
    const model = demoModel();
    const landscape = model.views.landscape!;
    const implied = deriveEdges(model, landscape, none, none, none).find((e) => e.data!.implied && e.source === 'home-banking' && e.target === 'core-bancario')!;
    expect(implied.data!.labelKey).toBe('core-client--core-bancario');
    const moved: View = { ...landscape, edges: { ...landscape.edges, 'core-client--core-bancario': { labelAt: 0.3 } } };
    const again = deriveEdges({ ...model, views: { ...model.views, landscape: moved } }, moved, none, none, none).find((e) => e.id === implied.id)!;
    expect(again.data!.labelAt).toBe(0.3);
  });

  it('corre la etiqueta que caería sobre el título de un marco', () => {
    const { model, view } = crossing(20);
    const [edge] = deriveEdges(model, view, none, none, none);
    const title = frameTitleRect(model.elements.portal!, { x: 0, y: 0, w: 600, h: 300 });
    expect(overlaps(labelRect(model, view, { ...edge!, data: { ...edge!.data!, labelT: undefined } }), title)).toBe(true);
    expect(edge!.data!.labelT).toBeDefined();
    expect(overlaps(labelRect(model, view, edge!), title)).toBe(false);
  });

  it('el resto del marco es fondo: la etiqueta queda en el medio', () => {
    const { model, view } = crossing(200);
    const [edge] = deriveEdges(model, view, none, none, none);
    expect(edge!.data!.labelT).toBeUndefined();
  });

  it('la franja del título es tan ancha como el texto y tan alta como sus líneas', () => {
    const frame = { x: 100, y: 50, w: 900, h: 400 };
    const plain: Element = { id: 'dc', kind: 'node', name: 'Datacenter central', node: { type: 'datacenter' } };
    const withIds: Element = { ...plain, addresses: ['10.0.0.0/16'] };
    const group: Element = { id: 'g', kind: 'group', name: 'AWS', group: { provider: 'aws', region: 'us-east-1' } };
    const system: Element = { id: 's', kind: 'system', name: 'Home Banking' };
    for (const el of [plain, withIds, group, system]) {
      const r = frameTitleRect(el, frame);
      expect({ x: r.x, y: r.y }).toEqual({ x: 100, y: 50 });
      expect(r.w).toBeGreaterThan(100);
      expect(r.w).toBeLessThan(frame.w / 2);
    }
    expect(frameTitleRect(plain, frame).h).toBeLessThan(frameTitleRect(withIds, frame).h);
    expect(frameTitleRect(withIds, frame).h).toBeGreaterThanOrEqual(56);
    expect(frameTitleRect(withIds, frame).h).toBeLessThanOrEqual(64);
    // La descripción de un nodo suma hasta dos renglones a la franja, y nada en un sistema abierto.
    const short = frameTitleRect({ ...plain, description: 'Sitio principal.' }, frame);
    const long = frameTitleRect({ ...plain, description: 'Appliance virtual que mide la red de cajeros y de sucursales, sin ruteo entre ellas, con una interfaz en cada red.' }, frame);
    expect(short.h).toBe(frameTitleRect(plain, frame).h + 16);
    expect(long.h).toBe(frameTitleRect(plain, frame).h + 30);
    expect(long.w).toBeGreaterThan(short.w);
    expect(long.w).toBeLessThanOrEqual(frame.w / 2);
    expect(frameTitleRect({ ...system, description: 'Banca por Internet.' }, frame)).toEqual(frameTitleRect(system, frame));
    // Nunca más ancha que el marco.
    expect(frameTitleRect({ ...plain, name: 'x'.repeat(200) }, frame).w).toBeLessThanOrEqual(frame.w);
  });
});

describe('deriveBoundary', () => {
  it('envuelve a los hijos del scope con margen', () => {
    const model = demoModel();
    const view = model.views['pagos-api-components']!;
    const nodes = deriveNodes(model, view, none);
    const boundary = deriveBoundary(model, view, nodes)!;
    expect(boundary.id).toBe('boundary:pagos-api');
    // Componentes entre x -160..716 (core-client en 496 + 220 de ancho) → margen 40 a los lados y 56 arriba
    expect(boundary.position).toEqual({ x: -200, y: -56 });
    expect(boundary.width).toBe(716 - -160 + 80);
  });
});

describe('geometría', () => {
  it('computeGuides hace snap al borde más cercano dentro del umbral', () => {
    const { dx, dy, lines } = computeGuides({ x: 103, y: 50, w: 100, h: 40 }, [{ x: 100, y: 300, w: 120, h: 60 }], 6);
    expect(dx).toBe(-3);
    expect(dy).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ orientation: 'v', at: 100 });
  });

  it('align y distribute', () => {
    const rects = [
      { id: 'a', x: 0, y: 0, w: 100, h: 50 },
      { id: 'b', x: 30, y: 200, w: 60, h: 50 },
      { id: 'c', x: 500, y: 90, w: 100, h: 50 },
    ];
    expect(align(rects, 'left').get('b')).toEqual({ x: 0, y: 200 });
    expect(align(rects, 'vcenter').get('a')).toEqual({ x: 0, y: 100 });
    const d = distribute(rects, 'h');
    expect(d.get('b')!.x).toBeCloseTo(270);
  });

  it('layeredLayout ordena por capas siguiendo la dirección y tolera ciclos', () => {
    const rects = ['a', 'b', 'c', 'd'].map((id) => ({ id, x: 0, y: 0, w: 100, h: 50 }));
    const pos = layeredLayout(rects, [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'b' },
      { from: 'a', to: 'd' },
    ], { x: 0, y: 0 });
    expect(pos.get('a')!.y).toBe(0);
    expect(pos.get('b')!.y).toBeGreaterThan(0);
    expect(pos.get('c')!.y).toBeGreaterThan(pos.get('b')!.y);
    expect(pos.size).toBe(4);
  });
});

describe('política de los flujos en el lienzo', () => {
  const model = demoModel();
  const view = model.views['datacenter-red-prod']!;
  const edges = deriveEdges(model, view, none, none, none);
  const edge = (id: string) => edges.find((e) => e.id === id)!;

  it('la línea lleva la política con la que se dibuja', () => {
    expect(edge('vlan-cajeros--vlan-sucursales').data).toMatchObject({ policy: 'denied', bidirectional: true });
    expect(edge('equipo-redes--fw-perimetral').data!.policy).toBe('conditional');
    expect(edge('sonda-monitoreo--enlace-sucursales').data!.policy).toBe('optional');
    // Con un protocolo permitido, la flecha es normal: el denegado se marca en su renglón.
    expect(edge('sonda-monitoreo--cajeros').data!.policy).toBeUndefined();
    expect(edge('sonda-monitoreo--consola-monitoreo').data!.policy).toBeUndefined();
  });

  it('por lo denegado y lo deshabilitado no corre el flujo animado', () => {
    const off: Relation = { ...model.relations['sonda-monitoreo--consola-monitoreo']!, policy: 'disabled', protocols: ['syslog'] };
    const next = { ...model, relations: { ...model.relations, [off.id]: off } };
    const drawn = deriveEdges(next, view, none, none, none).find((e) => e.id === off.id)!;
    expect(drawn.data).toMatchObject({ policy: 'disabled', flow: null });
    expect(edge('vlan-cajeros--vlan-sucursales').data!.flow).toBeNull();
  });
});

describe('flechas que entran a un marco por arriba', () => {
  const model = demoModel();
  const view = model.views['home-banking-despliegue-prod']!;
  const rect = (id: string): Rect => ({ x: view.nodes[id]!.x, y: view.nodes[id]!.y, ...sizeOf(model.elements[id]!, view.nodes[id]!) });

  it('llevan los marcos a los que entran y pasan al costado de sus títulos', () => {
    const edges = deriveEdges(model, view, new Set(), new Set(), new Set());
    const session = edges.find((e) => e.source === 'plataforma' && e.target === 'bastion-prod')!;
    const titles = session.data!.titles!;
    expect(titles.map((t) => t.id).sort()).toEqual(['aws-prod', 'subnet-publica-prod', 'vpc-prod']);
    const frames = titles.map((t) => {
      const frame = rect(t.id);
      return { frame, title: { x: frame.x + t.x, y: frame.y + t.y, w: t.w, h: t.h } };
    });
    // Derecha, pisaría el título de un marco al que entra; con el desvío, ninguno.
    const crossings = (via: { x: number; y: number }[]) => {
      const ends = edgeEnds(rect('plataforma'), rect('bastion-prod'), { points: via });
      const chain = [{ x: ends.sourceX, y: ends.sourceY }, ...via, { x: ends.targetX, y: ends.targetY }];
      return frames.filter(({ title }) => chain.some((p, i) => i + 1 < chain.length && segmentCrosses(p, chain[i + 1]!, title))).length;
    };
    const via = titleDetour(rect('plataforma'), rect('bastion-prod'), frames);
    expect(crossings([])).toBeGreaterThanOrEqual(1);
    expect(via.length).toBeGreaterThanOrEqual(1);
    expect(crossings(via)).toBe(0);
    // No se guarda nada: el lienzo no tiene estilo para esa flecha.
    expect(view.edges?.['plataforma--bastion-prod']).toBeUndefined();
  });

  it('una flecha que no entra ni sale de ningún marco no lleva nada', () => {
    const edges = deriveEdges(model, view, new Set(), new Set(), new Set());
    const inside = edges.find((e) => e.source === 'cdn-prod' && e.target === 'web-app-prod')!;
    expect(inside.data!.titles).toBeUndefined();
  });
});
