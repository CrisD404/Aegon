import type { Edge, Node } from '@xyflow/react';
import {
  c4ChildrenOf,
  childLevelOf,
  childViewOf,
  descendantsOf,
  edgeLabelSize,
  edgeLabelSizes,
  indexOf,
  isExpandedInView,
  isFrameInView,
  isNetworkRelation,
  mergedStatus,
  mostOpenPolicy,
  projectedEdges,
  relationPolicy,
  relationStatusOf,
  representativeInView,
  sizeOf,
  statusOf,
  visualParentOf as coreVisualParentOf,
  type EdgeAnchor,
  type EdgeShape,
  type Element,
  type ElementOf,
  type Id,
  type Level,
  type Model,
  type Policy,
  type Relation,
  type Status,
  type View,
} from '@aegon/core';
import { edgeEnds, floatingEnds, laneRects, pointOnEdge, routedPointAlong, titleDetour, type Rect } from './edges/geometry.ts';
import { edgePort, hasPorts, layoutPorts } from './interfaces.ts';
import { frameTitleRect } from './frames.ts';

export { boundaryCaption, deploymentCaption, frameTitleRect, groupDetail, openCaption } from './frames.ts';

/**
 * Estado que se dibuja en un nodo (nuevo, se modifica, se da de baja, retirado). `statusMark` dice
 * si lleva la etiqueta: lo que lo hereda de un marco que está en el mismo lienzo solo toma el color.
 */
export interface StatusData {
  status?: Exclude<Status, 'live'>;
  statusMark?: boolean;
}

export interface ElementNodeData extends Record<string, unknown>, StatusData {
  element: Element;
  level: Level;
  /** Hijos C4 (containers de un sistema, componentes de un container). */
  childCount: number;
  /** En cuántos lienzos aparece el elemento. */
  viewCount: number;
  canDrill: boolean;
  hasChildView: boolean;
  fresh: boolean;
  /** Solo instancias: el elemento que despliega (su tipo, ícono y tecnología). */
  target?: Element;
}

export interface GroupNodeData extends Record<string, unknown>, StatusData {
  element: ElementOf<'group'>;
  fresh: boolean;
}

export interface DeploymentNodeData extends Record<string, unknown>, StatusData {
  element: ElementOf<'node'>;
  fresh: boolean;
}

export interface BoundaryNodeData extends Record<string, unknown>, StatusData {
  element: Element;
}

/** Sistema o contenedor abierto en el lugar: un marco con sus hijos adentro. */
export interface OpenNodeData extends Record<string, unknown>, StatusData {
  element: Element;
  /** Hijos C4 que tiene en el modelo (los muestre o no este lienzo). */
  childCount: number;
  fresh: boolean;
}

export type ElementFlowNode = Node<ElementNodeData, 'element'>;
export type GroupFlowNode = Node<GroupNodeData, 'group'>;
export type DeploymentFlowNode = Node<DeploymentNodeData, 'deployment'>;
export type BoundaryFlowNode = Node<BoundaryNodeData, 'boundary'>;
export type OpenFlowNode = Node<OpenNodeData, 'open'>;
export type AegonNode = ElementFlowNode | GroupFlowNode | DeploymentFlowNode | BoundaryFlowNode | OpenFlowNode;

/** Tipos de nodo de ReactFlow que son marcos (contienen a otros). */
export const FRAME_NODE_TYPES = new Set(['group', 'deployment', 'open']);

export interface RelationEdgeData extends Record<string, unknown> {
  relations: Relation[];
  implied: boolean;
  shape: EdgeShape;
  bidirectional: boolean;
  flow: EdgeFlow | null;
  fresh: boolean;
  /** Estado de la línea (nueva, se modifica, se da de baja); sin valor, existe y no cambia. */
  status?: Exclude<Status, 'live'>;
  /** La línea lleva la etiqueta del estado: está marcada ella (si lo toma de un extremo, solo el color). */
  statusMark?: boolean;
  /** Política con la que se dibuja la línea (opcional, deshabilitada, condicional, denegada); sin valor, permitida. */
  policy?: Exclude<Policy, 'allowed'>;
  /** Despliegue: relación lógica dibujada entre instancias (no hay camino de red explícito). */
  projected?: boolean;
  /** Despliegue: tramo de red (toca un nodo, infraestructura o instancia). */
  network?: boolean;
  /** Dónde va la etiqueta sobre el trazo (0 a 1) si en el medio tapa algo; sin valor, al medio. */
  labelT?: number;
  /**
   * Ida y vuelta: dónde va la etiqueta de cada sentido (`[vuelta, ida]`, cada una del lado de la
   * punta a la que apunta). Sin valor, lo decide la flecha: separadas si entran, o apiladas.
   */
  labelTs?: readonly [number, number];
  /**
   * Marcos a la vista a los que la flecha entra o de los que sale, con el lugar de su título
   * (relativo al marco): si entra por arriba, lo esquiva sola. No se guarda en el archivo.
   */
  titles?: readonly { id: Id; x: number; y: number; w: number; h: number }[];
  /** Relación bajo la que el lienzo guarda el estilo de esta línea; sin valor (implícitas), no se acomoda. */
  routeKey?: Id;
  /** Recorrido acomodado a mano: puntos por donde pasa, en coordenadas del lienzo. */
  points?: readonly { x: number; y: number }[];
  /** Dónde estaban origen y destino cuando se guardó el recorrido (x, y de cada uno): si se mueven juntos, los puntos los siguen. */
  placedAt?: readonly [number, number, number, number];
  /** Punta fija en el origen o en el destino: de qué lado del nodo toca, y a qué altura. */
  fromAt?: EdgeAnchor;
  toAt?: EdgeAnchor;
  /** Relación bajo la que el lienzo guarda dónde va la etiqueta de esta línea (también las implícitas). */
  labelKey?: Id;
  /** Etiqueta movida a mano: a qué altura del trazo va (0 a 1). La de la vuelta, en `backLabelAt`. */
  labelAt?: number;
  backLabelAt?: number;
  /**
   * Puerto de red (`equipo#posición`) en el que termina la línea en vez de en el nodo: la interfaz
   * por la que ese extremo habla con el otro, cuando está enchufada al marco de su red.
   */
  fromPort?: string;
  toPort?: string;
  /**
   * Carril: cuánto se corre la línea a un costado (en píxeles) cuando comparte sus dos puntas con
   * otra, para no dibujarse encima. Pasa con lo que corre dentro de un equipo, que sale por los
   * puertos del equipo: dos cosas suyas pueden ir por el mismo puerto al mismo destino.
   */
  lane?: number;
}

export type RelationFlowEdge = Edge<RelationEdgeData, 'relation'>;

export const BOUNDARY_PREFIX = 'boundary:';
export const IMPLIED_PREFIX = 'implied:';
export const PROJECTED_PREFIX = 'projected:';

/** Relación que el lienzo deriva (implícita o proyectada): no es una relación del modelo. */
export function derivedEdgeEnds(id: string): { from: Id; to: Id } | null {
  const prefix = id.startsWith(IMPLIED_PREFIX)
    ? IMPLIED_PREFIX
    : id.startsWith(PROJECTED_PREFIX)
      ? PROJECTED_PREFIX
      : null;
  if (!prefix) return null;
  const [from, to] = id.slice(prefix.length).split('>');
  return from && to ? { from, to } : null;
}

/** Cuántos marcos del lienzo contienen a este (los marcos se dibujan de afuera hacia adentro). */
function frameDepth(model: Model, view: View, id: Id): number {
  let depth = 0;
  let current = model.elements[id] ? coreVisualParentOf(model, view, model.elements[id]!) : undefined;
  const seen = new Set<Id>([id]);
  while (current && !seen.has(current)) {
    seen.add(current);
    depth++;
    current = model.elements[current] ? coreVisualParentOf(model, view, model.elements[current]!) : undefined;
  }
  return depth;
}

/** Marco (grupo o nodo de despliegue ubicado en este lienzo) que contiene visualmente al elemento. */
export const visualParentOf = coreVisualParentOf;

// Cache de `data` por elemento: si nada cambió se reutiliza el mismo objeto y el nodo memoizado
// no se vuelve a renderizar.
const dataCache = new WeakMap<
  Element,
  { key: string; data: ElementNodeData | GroupNodeData | DeploymentNodeData | OpenNodeData }
>();

function nodeData(
  el: Element,
  extra:
    | Omit<ElementNodeData, 'element'>
    | Omit<GroupNodeData, 'element'>
    | Omit<DeploymentNodeData, 'element'>
    | Omit<OpenNodeData, 'element'>,
) {
  const key = JSON.stringify(extra);
  const cached = dataCache.get(el);
  if (cached && cached.key === key) return cached.data;
  const data = { element: el, ...extra } as ElementNodeData | GroupNodeData | DeploymentNodeData | OpenNodeData;
  dataCache.set(el, { key, data });
  return data;
}

/**
 * Estado con el que se dibuja un elemento. La etiqueta va donde se declara: lo que hereda de un
 * marco que está en este lienzo (o del sistema abierto, que es el marco del lienzo) solo se tiñe.
 */
export function statusData(model: Model, view: View, id: Id): StatusData {
  const info = statusOf(model, id);
  if (info.status === 'live') return {};
  const shown = info.from === 'ancestor' && !!info.source && (!!view.nodes[info.source] || (view.level !== 'deployment' && view.scope === info.source));
  return { status: info.status, statusMark: !shown };
}

/** Estado de una línea que junta relaciones, evaluado entre los extremos que se dibujan. */
function edgeStatus(model: Model, relations: readonly Relation[], ends?: readonly Id[]): { status?: Exclude<Status, 'live'>; statusMark?: boolean } {
  const infos = relations.map((r) => relationStatusOf(model, r, ends ?? [r.from, r.to]));
  const status = mergedStatus(infos.map((i) => i.status));
  if (status === 'live') return {};
  return { status, statusMark: infos.some((i) => i.from === 'own') };
}

/** Política de una línea que junta relaciones: la más abierta (si alguna pasa, la línea es normal). */
function edgePolicy(relations: readonly Relation[]): { policy?: Exclude<Policy, 'allowed'> } {
  const policy = mostOpenPolicy(relations.map((r) => relationPolicy(r)));
  return policy === 'allowed' ? {} : { policy };
}

/** Por una línea denegada o deshabilitada no pasa nada: no "fluye" al seleccionar un extremo. */
const quiet = (data: { policy?: Policy }) => data.policy === 'denied' || data.policy === 'disabled';

/** Dónde quedó la etiqueta de una línea si se la movió a mano, guardado bajo la relación `key`. */
function labelData(view: View, key: Id): Pick<RelationEdgeData, 'labelKey' | 'labelAt' | 'backLabelAt'> {
  const style = view.edges?.[key];
  return {
    labelKey: key,
    ...(style?.labelAt !== undefined ? { labelAt: style.labelAt } : {}),
    ...(style?.backLabelAt !== undefined ? { backLabelAt: style.backLabelAt } : {}),
  };
}

/** Lo acomodado a mano de una línea del lienzo (recorrido, puntas fijas y etiqueta), guardado bajo la relación `key`. */
function routeData(view: View, key: Id, from: Id, to: Id): Pick<RelationEdgeData, 'routeKey' | 'points' | 'placedAt' | 'fromAt' | 'toAt' | 'labelKey' | 'labelAt' | 'backLabelAt'> {
  const style = view.edges?.[key];
  const a = view.nodes[from];
  const b = view.nodes[to];
  return {
    routeKey: key,
    ...labelData(view, key),
    ...(style?.from ? { fromAt: style.from } : {}),
    ...(style?.to ? { toAt: style.to } : {}),
    ...(style?.points?.length && a && b ? { points: style.points, placedAt: [a.x, a.y, b.x, b.y] as const } : {}),
  };
}

/** Nodos de ReactFlow para un lienzo. Las posiciones del YAML son absolutas; ReactFlow usa relativas al grupo. */
export function deriveNodes(model: Model, view: View, fresh: ReadonlySet<Id>): AegonNode[] {
  const idx = indexOf(model);
  const groups: (GroupFlowNode | DeploymentFlowNode | OpenFlowNode)[] = [];
  const others: ElementFlowNode[] = [];

  for (const [id, layout] of Object.entries(view.nodes)) {
    const el = model.elements[id];
    if (!el) continue;
    const size = sizeOf(el, layout);
    const parentId = visualParentOf(model, view, el);
    const parentLayout = parentId ? view.nodes[parentId] : undefined;
    const position = parentLayout
      ? { x: layout.x - parentLayout.x, y: layout.y - parentLayout.y }
      : { x: layout.x, y: layout.y };
    if (el.kind === 'group') {
      groups.push({
        id,
        type: 'group',
        position,
        width: size.w,
        height: size.h,
        ...(parentId ? { parentId } : {}),
        zIndex: -10 + frameDepth(model, view, id),
        data: nodeData(el, { fresh: fresh.has(id), ...statusData(model, view, id) }) as GroupNodeData,
      });
      continue;
    }
    if (el.kind === 'node') {
      groups.push({
        id,
        type: 'deployment',
        position,
        width: size.w,
        height: size.h,
        ...(parentId ? { parentId } : {}),
        zIndex: -10 + frameDepth(model, view, id),
        data: nodeData(el, { fresh: fresh.has(id), ...statusData(model, view, id) }) as DeploymentNodeData,
      });
      continue;
    }
    if (isExpandedInView(view, id)) {
      groups.push({
        id,
        type: 'open',
        position,
        width: size.w,
        height: size.h,
        ...(parentId ? { parentId } : {}),
        zIndex: -10 + frameDepth(model, view, id),
        data: nodeData(el, { childCount: c4ChildrenOf(model, id).length, fresh: fresh.has(id), ...statusData(model, view, id) }) as OpenNodeData,
      });
      continue;
    }
    const target = el.kind === 'instance' ? model.elements[el.instance.of] : undefined;
    const drillLevel = childLevelOf(el.kind);
    const childCount = drillLevel
      ? (idx.childrenOf.get(id) ?? []).filter((c) => {
          const kind = model.elements[c]?.kind;
          return drillLevel === 2
            ? kind === 'container' || kind === 'store' || kind === 'bus'
            : kind === 'component';
        }).length
      : 0;
    others.push({
      id,
      type: 'element',
      position,
      width: size.w,
      height: size.h,
      ...(parentId ? { parentId } : {}),
      data: nodeData(el, {
        level: view.level,
        childCount,
        viewCount: (idx.viewsContaining.get(id) ?? []).length,
        canDrill: !!drillLevel,
        hasChildView: !!childViewOf(model, id),
        fresh: fresh.has(id),
        ...statusData(model, view, id),
        ...(target ? { target } : {}),
      }) as ElementNodeData,
    });
  }
  // ReactFlow exige que los padres vayan antes que los hijos.
  groups.sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0) || a.id.localeCompare(b.id));
  return [...groups, ...others];
}

/** Rectángulos absolutos de los nodos (resolviendo la jerarquía de grupos). */
export function absoluteRects(
  nodes: readonly Node[],
): Map<string, { x: number; y: number; w: number; h: number }> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, { x: number; y: number; w: number; h: number }>();
  const resolve = (n: Node, depth = 0): { x: number; y: number } => {
    const cached = out.get(n.id);
    if (cached) return cached;
    if (!n.parentId || depth > 20) return n.position;
    const parent = byId.get(n.parentId);
    if (!parent) return n.position;
    const p = resolve(parent, depth + 1);
    return { x: p.x + n.position.x, y: p.y + n.position.y };
  };
  for (const n of nodes) {
    const pos = resolve(n);
    out.set(n.id, {
      x: pos.x,
      y: pos.y,
      w: n.measured?.width ?? n.width ?? 0,
      h: n.measured?.height ?? n.height ?? 0,
    });
  }
  return out;
}

/** Elemento abierto (L2/L3) que el lienzo dibuja como marco alrededor de sus hijos. */
function boundaryScope(model: Model, view: View): Element | null {
  if (!view.scope || view.level === 'deployment') return null;
  return model.elements[view.scope] ?? null;
}

/** Rectángulo del marco del elemento abierto: los hijos ubicados, con margen y lugar para el título. */
function boundaryBox(model: Model, scope: Id, rects: ReadonlyMap<string, Rect>): Rect {
  const inside = new Set(descendantsOf(model, scope));
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const [id, r] of rects) {
    if (!inside.has(id)) continue;
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w);
    y2 = Math.max(y2, r.y + r.h);
  }
  const pad = 40;
  const top = 56;
  if (!Number.isFinite(x1)) {
    x1 = 0;
    y1 = 0;
    x2 = 560;
    y2 = 320;
  }
  return {
    x: x1 - pad,
    y: y1 - top,
    w: Math.max(x2 - x1 + pad * 2, 320),
    h: Math.max(y2 - y1 + top + pad, 200),
  };
}

/** Marco del elemento abierto (L2/L3) que envuelve a sus hijos ubicados. */
export function deriveBoundary(
  model: Model,
  view: View,
  nodes: readonly Node[],
): BoundaryFlowNode | null {
  const scope = boundaryScope(model, view);
  if (!scope) return null;
  const box = boundaryBox(
    model,
    scope.id,
    absoluteRects(nodes.filter((n) => n.type !== 'boundary')),
  );
  return {
    id: `${BOUNDARY_PREFIX}${scope.id}`,
    type: 'boundary',
    position: { x: box.x, y: box.y },
    width: box.w,
    height: box.h,
    // Tamaño conocido: si ReactFlow tuviera que medirlo, emitiría un cambio de dimensiones en
    // cada actualización y re-renderizaría todo el lienzo en bucle.
    measured: { width: box.w, height: box.h },
    selectable: false,
    draggable: false,
    focusable: false,
    connectable: false,
    zIndex: -20,
    data: { element: scope, ...statusData(model, view, scope.id) },
  };
}

/**
 * Sentido del flujo respecto de la selección: `out` = dependencia del seleccionado (se anima en
 * el sentido del trazo), `out-reverse` = dependencia en una relación bidireccional dibujada al
 * revés, `in` = alguien depende del seleccionado (solo se resalta).
 */
export type EdgeFlow = 'out' | 'out-reverse' | 'in';

function flowOf(
  source: Id,
  target: Id,
  bidirectional: boolean,
  selected: ReadonlySet<Id>,
): EdgeFlow | null {
  if (!selected.size) return null;
  if (selected.has(source)) return 'out';
  if (selected.has(target)) return bidirectional ? 'out-reverse' : 'in';
  return null;
}

/**
 * Relaciones del lienzo. Si un extremo no está ubicado, se usa el ancestro que sí lo está
 * (relación implícita, dibujada punteada). Hay una sola línea por par de nodos: las implícitas
 * entre el mismo par se agrupan y, si van en ambos sentidos, se dibujan bidireccionales.
 */
export function deriveEdges(
  model: Model,
  view: View,
  selectedNodes: ReadonlySet<Id>,
  selectedEdges: ReadonlySet<Id>,
  fresh: ReadonlySet<Id>,
): RelationFlowEdge[] {
  const out: RelationFlowEdge[] = [];
  const implied = new Map<string, { from: Id; to: Id; relations: Relation[]; both: boolean }>();
  const directPairs = new Set<string>();
  const pairKey = (a: Id, b: Id) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  // Con interfaces de red en el lienzo, una flecha puede terminar en el puerto por el que pasa.
  const withPorts = hasPorts(model, view);
  const portData = (a: Id, b: Id): Pick<RelationEdgeData, 'fromPort' | 'toPort'> => {
    if (!withPorts) return {};
    const fromPort = edgePort(model, view, a, b);
    const toPort = edgePort(model, view, b, a);
    return { ...(fromPort ? { fromPort } : {}), ...(toPort ? { toPort } : {}) };
  };

  for (const rel of Object.values(model.relations)) {
    const style = view.edges?.[rel.id];
    if (style?.hidden) continue;
    const a = representativeInView(model, view, rel.from);
    const b = representativeInView(model, view, rel.to);
    if (!a || !b || a === b) continue;
    if (a === rel.from && b === rel.to) {
      const key = pairKey(a, b);
      if (directPairs.has(key)) continue; // YAML editado a mano con relaciones repetidas
      directPairs.add(key);
      const bidirectional = rel.direction === 'bidirectional';
      out.push({
        id: rel.id,
        type: 'relation',
        source: a,
        target: b,
        selected: selectedEdges.has(rel.id),
        data: {
          relations: [rel],
          implied: false,
          shape: style?.shape ?? 'curved',
          bidirectional,
          flow: quiet(edgePolicy([rel])) ? null : flowOf(a, b, bidirectional, selectedNodes),
          fresh: fresh.has(rel.id),
          ...edgeStatus(model, [rel]),
          ...edgePolicy([rel]),
          ...routeData(view, rel.id, a, b),
          ...portData(a, b),
          ...(view.level === 'deployment' && isNetworkRelation(model, rel)
            ? { network: true }
            : {}),
        },
      });
    } else {
      const key = pairKey(a, b);
      const entry = implied.get(key);
      if (!entry)
        implied.set(key, {
          from: a,
          to: b,
          relations: [rel],
          both: rel.direction === 'bidirectional',
        });
      else {
        entry.relations.push(rel);
        if (entry.from !== a || rel.direction === 'bidirectional') entry.both = true;
      }
    }
  }

  for (const [key, entry] of implied) {
    if (directPairs.has(key)) continue;
    const id = `${IMPLIED_PREFIX}${entry.from}>${entry.to}`;
    const relations = entry.relations.sort((x, y) => x.id.localeCompare(y.id));
    out.push({
      id,
      type: 'relation',
      source: entry.from,
      target: entry.to,
      selected: selectedEdges.has(id),
      deletable: false,
      data: {
        relations,
        implied: true,
        shape: 'curved',
        bidirectional: entry.both,
        flow: quiet(edgePolicy(relations)) ? null : flowOf(entry.from, entry.to, entry.both, selectedNodes),
        fresh: false,
        ...edgePolicy(relations),
        // Una implícita no se acomoda, pero su etiqueta sí se mueve: se guarda bajo su primera relación.
        ...labelData(view, relations[0]!.id),
        ...portData(entry.from, entry.to),
      },
    });
  }

  // Despliegue: relaciones lógicas entre las instancias que no tienen un camino de red dibujado.
  if (view.level === 'deployment') {
    const explicit = out.map((e) => ({
      from: e.source,
      to: e.target,
      relations: e.data!.relations,
      implied: e.data!.implied,
      bidirectional: e.data!.bidirectional,
    }));
    for (const p of projectedEdges(model, view, explicit)) {
      const id = `${PROJECTED_PREFIX}${p.from}>${p.to}`;
      out.push({
        id,
        type: 'relation',
        source: p.from,
        target: p.to,
        selected: selectedEdges.has(id),
        deletable: false,
        data: {
          relations: p.relations,
          implied: false,
          projected: true,
          shape: view.edges?.[p.relations[0]!.id]?.shape ?? 'curved',
          bidirectional: p.bidirectional,
          flow: quiet(edgePolicy(p.relations)) ? null : flowOf(p.from, p.to, p.bidirectional, selectedNodes),
          fresh: false,
          ...edgeStatus(model, p.relations, [p.from, p.to]),
          ...edgePolicy(p.relations),
          ...routeData(view, p.relations[0]!.id, p.from, p.to),
          ...portData(p.from, p.to),
        },
      });
    }
  }
  assignLanes(out);
  placeEdgeLabels(model, view, out);
  return out;
}

/** Separación entre dos flechas que van en carriles vecinos. */
const LANE_GAP = 10;

/** Abre en carriles paralelos las flechas que pasan por un puerto de red y comparten sus dos puntas. */
function assignLanes(edges: RelationFlowEdge[]): void {
  const groups = new Map<string, RelationFlowEdge[]>();
  for (const edge of edges) {
    const data = edge.data;
    if (!data || (!data.fromPort && !data.toPort)) continue;
    const a = data.fromPort ?? edge.source;
    const b = data.toPort ?? edge.target;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    groups.set(key, [...(groups.get(key) ?? []), edge]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    group.forEach((edge, i) => {
      edge.data!.lane = (i - (group.length - 1) / 2) * LANE_GAP;
    });
  }
}

/** Puntos del trazo donde se prueba la etiqueta: primero el medio, después hacia los extremos. */
const LABEL_SPOTS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.27, 0.73, 0.2, 0.8];
/**
 * Si ninguno de esos queda libre se busca un lugar libre más fino y más cerca de las puntas, también
 * del medio hacia afuera: el hueco puede ser angosto, como el que queda entre un nodo y otro que la
 * flecha pasa por detrás.
 */
const FINE_SPOTS = Array.from({ length: 22 }, (_, i) => (i + 1) * 2).flatMap((d) => [(50 - d) / 100, (50 + d) / 100]);
/** Ida y vuelta: dónde se prueba la etiqueta de la ida (del lado del destino); la de la vuelta, espejada. */
const WAY_SPOTS = [0.7, 0.64, 0.76, 0.6, 0.8];
/** Aire alrededor de la etiqueta al comparar con nodos y con otras etiquetas. */
const LABEL_AIR = 6;
const CELL = 256;

/**
 * Ubica la etiqueta de cada flecha donde no tape un nodo, el título de un marco ni otra etiqueta:
 * la prueba en el medio del trazo y, si choca, la corre a lo largo de la curva, primero de a pasos
 * largos y después de a pasos cortos. Las flechas cortas eligen primero (tienen menos lugar); las
 * largas se acomodan después. Si no hay ningún lugar libre, queda donde tapa menos.
 */
function placeEdgeLabels(model: Model, view: View, edges: RelationFlowEdge[]): void {
  const rects = new Map<Id, Rect>();
  for (const [id, layout] of Object.entries(view.nodes)) {
    const el = model.elements[id];
    if (el) rects.set(id, { x: layout.x, y: layout.y, ...sizeOf(el, layout) });
  }
  // Índice por celdas de lo que no se puede tapar: nodos, títulos de los marcos (el resto del marco
  // es fondo) y etiquetas ya ubicadas.
  const grid = new Map<string, Rect[]>();
  const cells = (r: Rect) => {
    const keys: string[] = [];
    for (let cx = Math.floor(r.x / CELL); cx <= Math.floor((r.x + r.w) / CELL); cx++) {
      for (let cy = Math.floor(r.y / CELL); cy <= Math.floor((r.y + r.h) / CELL); cy++)
        keys.push(`${cx},${cy}`);
    }
    return keys;
  };
  const add = (r: Rect) => {
    for (const k of cells(r)) grid.set(k, [...(grid.get(k) ?? []), r]);
  };
  for (const [id, r] of rects) {
    const el = model.elements[id]!;
    add(isFrameInView(model, view, id) ? frameTitleRect(el, r) : r);
  }
  const scope = boundaryScope(model, view);
  if (scope) add(frameTitleRect(scope, boundaryBox(model, scope.id, rects)));
  // Puertos de red: tampoco se tapan, y las flechas que terminan en uno se miden hasta ahí.
  const ports = new Map<string, Rect>();
  if (hasPorts(model, view)) {
    for (const p of layoutPorts(model, view, rects)) {
      add(p.rect);
      if (p.onNetwork) ports.set(p.key, p.rect);
    }
  }
  const endRects = (edge: RelationFlowEdge): [Rect | undefined, Rect | undefined] => {
    const s = (edge.data?.fromPort ? ports.get(edge.data.fromPort) : undefined) ?? rects.get(edge.source);
    const t = (edge.data?.toPort ? ports.get(edge.data.toPort) : undefined) ?? rects.get(edge.target);
    return s && t ? laneRects(s, t, edge.data?.lane) : [s, t];
  };
  // Marcos a los que cada flecha entra o de los que sale (contienen una sola de sus puntas): si
  // lo hace por arriba, esquiva su título. Las que se desvían llevan la etiqueta sobre su trazo.
  const frames = [...rects].filter(([id]) => isFrameInView(model, view, id)).map(([id, frame]) => ({ id, frame, title: frameTitleRect(model.elements[id]!, frame) }));
  const holds = (frame: Rect, r: Rect) => {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    return cx > frame.x && cx < frame.x + frame.w && cy > frame.y && cy < frame.y + frame.h;
  };
  const detoured = new Set<string>();
  for (const edge of edges) {
    const data = edge.data;
    const [s, t] = endRects(edge);
    if (!data || !s || !t) continue;
    const crossed = frames.filter((f) => f.id !== edge.source && f.id !== edge.target && holds(f.frame, s) !== holds(f.frame, t));
    if (!crossed.length) continue;
    data.titles = crossed.map(({ id, frame, title }) => ({ id, x: title.x - frame.x, y: title.y - frame.y, w: title.w, h: title.h }));
    if (!data.points?.length && !data.fromAt && !data.toAt && titleDetour(s, t, crossed).length) detoured.add(edge.id);
  }
  const covered = (r: Rect) => {
    const seen = new Set<Rect>();
    let area = 0;
    for (const k of cells(r)) {
      for (const o of grid.get(k) ?? []) {
        if (seen.has(o)) continue;
        seen.add(o);
        const w = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x);
        const h = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y);
        if (w > 0 && h > 0) area += w * h;
      }
    }
    return area;
  };

  // Las etiquetas movidas a mano quedan donde se las dejó, y las demás las esquivan.
  for (const edge of edges) {
    const data = edge.data;
    const [s, t] = endRects(edge);
    if (!data || !s || !t || (data.labelAt === undefined && data.backLabelAt === undefined)) continue;
    const ends = edgeEnds(s, t, { from: data.fromAt, to: data.toAt, points: data.points });
    const at = (u: number) =>
      data.points?.length
        ? routedPointAlong(data.shape, [{ x: ends.sourceX, y: ends.sourceY }, ...data.points, { x: ends.targetX, y: ends.targetY }], u)
        : pointOnEdge(data.shape, ends, u);
    const place = (box: { width: number; height: number } | null, u: number | undefined) => {
      const p = box && u !== undefined ? at(u) : null;
      if (box && p) add({ x: p.x - box.width / 2 - LABEL_AIR, y: p.y - box.height / 2 - LABEL_AIR, w: box.width + LABEL_AIR * 2, h: box.height + LABEL_AIR * 2 });
    };
    const sides = edgeLabelSizes(data);
    // Con la de la vuelta ubicada van separadas; si no, es una sola etiqueta (o las dos apiladas).
    if (data.backLabelAt !== undefined && sides.main && sides.back) {
      place(sides.main, data.labelAt ?? WAY_SPOTS[0]);
      place(sides.back, data.backLabelAt);
    } else {
      place(edgeLabelSize(data), data.labelAt ?? data.backLabelAt);
    }
  }

  const candidates = edges
    .map((edge) => {
      const [s, t] = endRects(edge);
      const size = edge.data ? edgeLabelSize(edge.data) : null;
      // Las acomodadas a mano llevan la etiqueta sobre su propio trazo: no se reubican.
      if (!s || !t || !size || edge.data!.shape === 'step' || edge.data!.points?.length || edge.data!.fromAt || edge.data!.toAt) return null;
      if (edge.data!.labelAt !== undefined || edge.data!.backLabelAt !== undefined) return null;
      if (detoured.has(edge.id)) return null;
      const ends = floatingEnds(s, t);
      return {
        edge,
        ends,
        size,
        sides: edgeLabelSizes(edge.data!),
        length: Math.hypot(ends.targetX - ends.sourceX, ends.targetY - ends.sourceY),
      };
    })
    .filter((c) => c !== null)
    .sort((a, b) => a.length - b.length);

  for (const { edge, ends, size, sides } of candidates) {
    const spot = (box: { width: number; height: number }, spots: readonly number[], fine = false) => {
      const at = (t: number) => {
        const p = pointOnEdge(edge.data!.shape, ends, t)!;
        const rect = {
          x: p.x - box.width / 2 - LABEL_AIR,
          y: p.y - box.height / 2 - LABEL_AIR,
          w: box.width + LABEL_AIR * 2,
          h: box.height + LABEL_AIR * 2,
        };
        return { t, rect, area: covered(rect) };
      };
      let best: { t: number; rect: Rect; area: number } | null = null;
      for (const t of spots) {
        const tried = at(t);
        if (!best || tried.area < best.area) best = tried;
        if (best.area === 0) return best;
      }
      // El paso fino solo sirve para encontrar un lugar libre: si no lo hay, vale el menos malo de los largos.
      if (fine) {
        for (const t of FINE_SPOTS) {
          const tried = at(t);
          if (tried.area === 0) return tried;
        }
      }
      return best;
    };
    // Ida y vuelta: cada etiqueta cerca de la punta a la que apunta, si entran sin pisarse.
    if (sides.main && sides.back) {
      const main = spot(sides.main, WAY_SPOTS);
      const back = spot(sides.back, WAY_SPOTS.map((t) => 1 - t));
      const clash = main && back && main.rect.x < back.rect.x + back.rect.w && back.rect.x < main.rect.x + main.rect.w && main.rect.y < back.rect.y + back.rect.h && back.rect.y < main.rect.y + main.rect.h;
      if (main && back && !clash) {
        edge.data!.labelTs = [back.t, main.t];
        add(main.rect);
        add(back.rect);
        continue;
      }
    }
    const best = spot(size, LABEL_SPOTS, true);
    if (!best) continue;
    if (best.t !== 0.5) edge.data!.labelT = best.t;
    add(best.rect);
  }
}
