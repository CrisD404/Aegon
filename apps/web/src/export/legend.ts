import { POLICIES, POLICY_HINT, POLICY_LABEL, STATUS_HINT, STATUS_LABEL, allViewEdges, isDeploymentKind, mostOpenPolicy, relationPolicies, relationPolicy, relationRefs, shieldOf, statusCounts, type Element, type Model, type Policy, type Secured, type Status, type View } from '@aegon/core';

/**
 * Leyenda de un lienzo exportado: solo lo que el diagrama usa (tipos de elemento y estilos de
 * línea), en el orden en que conviene leerlo.
 */

export type LegendShape = 'person' | 'box' | 'store' | 'bus' | 'frame' | 'group' | 'boundary' | 'infra' | 'instance';
export type LineStyle = 'solid' | 'implied' | 'network';

/** Estado presente en el lienzo (nuevo, se modifica, se da de baja, retirado). */
export interface LegendMark {
  status: Status;
  label: string;
  hint: string;
}

/** Política presente en el lienzo, en una flecha o en uno de sus protocolos (lo permitido no se anota). */
export interface LegendPolicy {
  policy: Exclude<Policy, 'allowed'>;
  label: string;
  hint: string;
  /** La muestra va con el color de los tramos de red (en un despliegue, casi todo lo es). */
  network?: boolean;
}

/** Políticas que aparecen en las relaciones dadas, de la más a la menos abierta. */
export function policiesIn(relations: Iterable<Parameters<typeof relationPolicies>[0]>): LegendPolicy[] {
  const present = new Set<Policy>();
  for (const r of relations) for (const p of relationPolicies(r)) present.add(p);
  return POLICIES.flatMap((policy) => (policy !== 'allowed' && present.has(policy) ? [{ policy, label: POLICY_LABEL[policy], hint: POLICY_HINT[policy].toLowerCase() }] : []));
}

/** Marcas de trazabilidad con el modelado de amenazas que el lienzo tiene a la vista. */
export interface LegendSecurity {
  /** Escudos presentes: con amenazas mitigadas, con alguna alta o crítica sin control, solo con controles. */
  shields: ('threats' | 'open' | 'controls')[];
  /** Alguna flecha lleva identificadores visibles. */
  refs: boolean;
  /** Algún marco dice su zona de confianza. */
  zones: boolean;
}

export interface LegendItem {
  key: string;
  label: string;
  /** Color (variable CSS de la hoja, ej. `--kind-container`). */
  color: string;
  shape: LegendShape;
  external?: boolean;
  hint?: string;
}

export interface LegendLine {
  key: LineStyle | 'bidirectional';
  label: string;
  style: LineStyle;
  both?: boolean;
}

const ORDER = ['actor', 'actor-ext', 'system', 'system-ext', 'container', 'component', 'store', 'bus', 'boundary', 'group', 'node', 'infra', 'instance', 'instance-replicas'];

export function legendFor(model: Model, view: View): { items: LegendItem[]; lines: LegendLine[]; marks: LegendMark[]; policies: LegendPolicy[]; pending: boolean; security: LegendSecurity } {
  const items = new Map<string, LegendItem>();
  const add = (item: LegendItem) => items.set(item.key, item);
  const placed = Object.keys(view.nodes)
    .map((id) => model.elements[id])
    .filter((e): e is Element => !!e);
  for (const el of placed) {
    const ext = el.scope === 'external';
    switch (el.kind) {
      case 'actor':
        add({ key: ext ? 'actor-ext' : 'actor', label: ext ? 'Persona externa' : 'Persona', color: '--kind-actor', shape: 'person', external: ext });
        break;
      case 'system':
        add({ key: ext ? 'system-ext' : 'system', label: ext ? 'Sistema externo' : 'Sistema', color: '--kind-system', shape: 'box', external: ext });
        break;
      case 'container':
        add({ key: 'container', label: 'Contenedor', color: '--kind-container', shape: 'box' });
        break;
      case 'component':
        add({ key: 'component', label: 'Componente', color: '--kind-component', shape: 'box' });
        break;
      case 'store':
        add({ key: 'store', label: 'Base de datos', color: '--kind-store', shape: 'store' });
        break;
      case 'bus':
        add({ key: 'bus', label: 'Bus de mensajería', color: '--kind-bus', shape: 'bus' });
        break;
      case 'group':
        add({ key: 'group', label: 'Grupo (nube, red, plataforma)', color: '--kind-group', shape: 'group' });
        break;
      case 'node':
        add({ key: 'node', label: 'Nodo de despliegue', color: '--kind-node', shape: 'frame', hint: 'datacenter, VPC, clúster, namespace…' });
        break;
      case 'infra':
        add({ key: 'infra', label: 'Infraestructura', color: '--kind-infra', shape: 'infra', hint: 'firewall, DNS, balanceador, ingress/egress…' });
        break;
      case 'instance': {
        const replicas = (el.instance.replicas ?? 1) > 1;
        add({ key: replicas ? 'instance-replicas' : 'instance', label: replicas ? 'Instancia con réplicas' : 'Instancia de un contenedor', color: '--kind-container', shape: 'instance' });
        break;
      }
    }
  }
  if (view.scope && view.level !== 'deployment' && model.elements[view.scope]) {
    const scope = model.elements[view.scope]!;
    add({ key: 'boundary', label: scope.kind === 'container' ? 'Límite del contenedor' : 'Límite del sistema', color: scope.kind === 'container' ? '--kind-container' : '--kind-system', shape: 'boundary' });
  }

  const lines = new Map<string, LegendLine>();
  for (const edge of allViewEdges(model, view)) {
    const network = view.level === 'deployment' && !edge.projected && edge.relations.some((r) => [r.from, r.to].some((id) => { const e = model.elements[id]; return !!e && isDeploymentKind(e.kind); }));
    // Lo denegado no es una flecha más: su muestra es la de la política (rojo, termina en ⊘).
    if (mostOpenPolicy(edge.relations.map((r) => relationPolicy(r))) === 'denied') continue;
    if (edge.implied) lines.set('implied', { key: 'implied', label: 'Relación implícita (entre elementos internos)', style: 'implied' });
    else if (network) lines.set('network', { key: 'network', label: 'Tramo de red', style: 'network' });
    else lines.set('solid', { key: 'solid', label: view.level === 'deployment' ? 'Relación entre contenedores' : 'Relación', style: 'solid' });
    if (edge.bidirectional) lines.set('bidirectional', { key: 'bidirectional', label: 'Bidireccional', style: network ? 'network' : 'solid', both: true });
  }
  const sortedItems = [...items.values()].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  const lineOrder = ['solid', 'network', 'implied', 'bidirectional'];
  const drawn = allViewEdges(model, view).flatMap((edge) => (edge.implied ? [] : edge.relations.map((r) => r.id)));
  const marks = statusCounts(model, Object.keys(view.nodes), drawn).map(({ status }) => ({ status, label: STATUS_LABEL[status], hint: STATUS_HINT[status].toLowerCase() }));
  const policies = policiesIn(allViewEdges(model, view).flatMap((edge) => edge.relations)).map((p) => (lines.has('network') ? { ...p, network: true } : p));
  // Algo a la vista (un elemento, una de sus interfaces o una flecha) marca un dato pendiente.
  const pending =
    Object.keys(view.nodes).some((id) => {
      const el = model.elements[id];
      return !!el && (!!el.pending?.length || ((el.kind === 'node' || el.kind === 'infra') && !!el.interfaces?.some((i) => i.pending?.length)));
    }) || allViewEdges(model, view).some((edge) => !edge.implied && edge.relations.length === 1 && !!edge.relations[0]!.pending?.length);
  // Trazabilidad: lo que lleva escudo (elementos a la vista y flechas de una relación sola), los
  // identificadores de las flechas y las zonas de los marcos.
  const single = allViewEdges(model, view).flatMap((edge) => (!edge.implied && edge.relations.length === 1 ? [edge.relations[0]!] : []));
  const secured: Secured[] = [...placed, ...single];
  const kinds = new Set(secured.flatMap((e) => { const mark = shieldOf(e); return mark ? [!mark.threats ? 'controls' : mark.open ? 'open' : 'threats'] as const : []; }));
  const security: LegendSecurity = {
    shields: (['threats', 'open', 'controls'] as const).filter((k) => kinds.has(k)),
    refs: single.some((r) => relationRefs(r).length > 0),
    zones: placed.some((el) => (el.kind === 'node' || el.kind === 'group') && !!el.zone),
  };
  return { items: sortedItems, lines: [...lines.values()].sort((a, b) => lineOrder.indexOf(a.key) - lineOrder.indexOf(b.key)), marks, policies, pending, security };
}
