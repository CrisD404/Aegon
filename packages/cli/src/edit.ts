import {
  CONTAINER_TYPES,
  DB_ENGINES,
  ELEMENT_KINDS,
  GROUP_PROVIDERS,
  INFRA_TYPES,
  INSTANCE_OF_KINDS,
  MESSAGE_BROKERS,
  NOTE_TONES,
  RISKS,
  controlIndex,
  NODE_TYPES,
  POLICIES,
  PROTOCOLS,
  TECHNOLOGIES,
  KINDS_WITH_TECHNOLOGY,
  applyOp,
  arrangeViewOp,
  batch,
  connectOp,
  createElementOp,
  findBroker,
  findEngine,
  findProtocol,
  findTechnology,
  freeNotePosition,
  freePositions,
  interfaceDiagnostics,
  nextInterfaceName,
  nextNoteId,
  noteAt,
  notePosition,
  placementProblem,
  relationBackWith,
  relationBetween,
  sortedValues,
  suggestProtocols,
  uniqueId,
  type CatalogItem,
  type ProtocolUse,
  type Control,
  type Threat,
  type ContainerType,
  type Direction,
  type Element,
  type ElementKind,
  type GroupProvider,
  type Id,
  type InfraType,
  type NetworkInterface,
  type NodeType,
  type Model,
  type NodeLayout,
  type NoteTone,
  type Op,
  type Policy,
  type Relation,
  type RelationPatch,
  type Risk,
  type Status,
  type ViewNote,
  elkArrangeOp,
  type ElkGraphNode,
} from '@aegon/core';
import { WorkspaceError, resolveRef } from './workspace.ts';

/**
 * Comandos de edición de alto nivel que comparten la CLI y el servidor MCP: aceptan IDs o
 * nombres, completan los catálogos (motor, broker, protocolos) y devuelven la `Op` a aplicar.
 */

const KIND_ALIASES: Readonly<Record<string, ElementKind>> = {
  actor: 'actor',
  person: 'actor',
  persona: 'actor',
  usuario: 'actor',
  system: 'system',
  sistema: 'system',
  container: 'container',
  contenedor: 'container',
  app: 'container',
  component: 'component',
  componente: 'component',
  store: 'store',
  db: 'store',
  database: 'store',
  base: 'store',
  'base-de-datos': 'store',
  bus: 'bus',
  queue: 'bus',
  cola: 'bus',
  topic: 'bus',
  group: 'group',
  grupo: 'group',
  node: 'node',
  nodo: 'node',
  'deployment-node': 'node',
  infra: 'infra',
  infrastructure: 'infra',
  infraestructura: 'infra',
  instance: 'instance',
  instancia: 'instance',
};

export function resolveKind(kind: string): ElementKind {
  const k = KIND_ALIASES[kind.trim().toLowerCase()];
  if (!k) throw new WorkspaceError('invalid-kind', `Tipo de elemento desconocido "${kind}": usá ${ELEMENT_KINDS.join(', ')}`);
  return k;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** ID del catálogo por ID, nombre o palabra clave (`postgres` → `postgresql`). */
function catalogId<T extends CatalogItem>(items: readonly T[], value: string, find: (id: string) => T | undefined): string | undefined {
  const direct = find(value) ?? find(value.toLowerCase());
  if (direct) return direct.id;
  const q = norm(value);
  return items.find((i) => norm(i.name) === q || i.keywords?.includes(q))?.id;
}

export interface AddElementInput {
  kind: string;
  name: string;
  id?: string;
  parent?: string;
  /** Lienzo donde ubicarlo; sin `at`, se busca un lugar libre. */
  view?: string;
  at?: { x: number; y: number };
  description?: string;
  docs?: string;
  technology?: string[];
  containerType?: string;
  role?: string;
  engine?: string;
  broker?: string;
  topics?: string[];
  provider?: string;
  region?: string;
  /** node: tipo (datacenter, cloud, network, cluster, namespace, server, vm…). */
  nodeType?: string;
  /** node: cuenta, suscripción o proyecto. */
  account?: string;
  /** node: tamaño o tipo de instancia (`m5.2xlarge`). */
  size?: string;
  /** node: cantidad de nodos iguales. */
  instances?: number;
  /** node y group: zona de confianza (`Restringida`, `DMZ`); se ve en el título del marco. */
  zone?: string;
  /** Amenazas identificadas sobre el elemento (del modelado de amenazas). */
  threats?: Threat[];
  /** Controles de seguridad que se aplican en el elemento. */
  controls?: Control[];
  /** node (red o subred): ID de la VLAN, de 1 a 4094. */
  vlan?: number;
  /** node (red o subred): puerta de enlace por defecto. */
  gateway?: string;
  /** infra: tipo (firewall, load-balancer, dns, ingress, egress…). */
  infraType?: string;
  /** instance: elemento que despliega (container, store, bus o system). */
  of?: string;
  /** instance: réplicas. */
  replicas?: number;
  /** node/infra/instance: IPs, hostnames, URLs. */
  addresses?: string[];
  /** node/infra/instance: ID del recurso en el proveedor. */
  resource?: string;
  /** node/infra: interfaces de red, una por red (la red, por ID o nombre; sin `name` sigue la serie eth0, eth1…). */
  interfaces?: { name?: string; network: string; address?: string; gateway?: string; pending?: string[] }[];
  /** Datos que todavía faltan definir (`VLAN ID por confirmar`). */
  pending?: string[];
  /** Ambientes donde existe (IDs del workspace). */
  environments?: string[];
  external?: boolean;
  status?: Status;
  risk?: Risk;
  tags?: string[];
  owner?: string;
  groups?: string[];
}

export interface AddElementPlan {
  op: Op;
  id: Id;
  element: Element;
  view?: Id;
  position?: NodeLayout;
  warnings: string[];
}

export function planAddElement(model: Model, input: AddElementInput): AddElementPlan {
  const kind = resolveKind(input.kind);
  const fallbackName = kind === 'instance' && input.of ? resolveRef(sortedValues(model.elements), input.of, 'elemento').name : '';
  const name = (input.name ?? '').trim() || fallbackName;
  if (!name) throw new WorkspaceError('invalid-name', 'El nombre no puede estar vacío');
  const warnings: string[] = [];
  const elements = sortedValues(model.elements);
  const fields: Record<string, unknown> = {};
  if (input.id) fields.id = input.id;
  if (input.description) fields.description = input.description;
  if (input.docs) fields.docs = input.docs;
  if (input.owner) fields.owner = input.owner;
  if (input.tags?.length) fields.tags = input.tags;
  if (input.status) fields.status = input.status;
  if (input.pending?.length) fields.pending = cleanPending(input.pending);
  if (input.threats?.length) fields.threats = input.threats;
  if (input.controls?.length) fields.controls = input.controls;
  if (input.zone?.trim()) {
    if (kind === 'node' || kind === 'group') fields.zone = input.zone.trim();
    else warnings.push('"zone" solo aplica a un nodo de despliegue o a un grupo: se ignora');
  }
  if (input.external) fields.scope = 'external';
  if (input.parent) fields.parent = resolveRef(elements, input.parent, 'elemento').id;
  if (input.groups?.length) fields.groups = input.groups.map((g) => resolveRef(elements, g, 'grupo').id);

  if (input.environments?.length) {
    const known = new Set((model.workspace.environments ?? []).map((e) => e.id));
    for (const env of input.environments) if (!known.has(env)) warnings.push(`El ambiente "${env}" no está definido en el workspace`);
    fields.environments = input.environments;
  }
  if (input.risk) {
    if (kind === 'actor' || kind === 'group' || kind === 'instance') warnings.push(`"risk" no aplica a un ${kind}: se ignora`);
    else fields.risk = input.risk;
  }
  if (input.technology?.length) {
    if (!KINDS_WITH_TECHNOLOGY.includes(kind)) {
      warnings.push(`"technology" solo aplica a system, container, component, node e infra (una base se describe por su motor, un bus por su broker y una instancia por lo que despliega)`);
    } else {
      fields.technology = normalizeTechnologies(input.technology, warnings);
    }
  }
  if (input.containerType) {
    if (kind !== 'container') warnings.push('"containerType" solo aplica a un container: se ignora');
    else if (!(CONTAINER_TYPES as readonly string[]).includes(input.containerType)) {
      throw new WorkspaceError('invalid-field', `containerType inválido "${input.containerType}": usá ${CONTAINER_TYPES.join(', ')}`);
    } else fields.containerType = input.containerType as ContainerType;
  }
  if (input.role) {
    if (kind !== 'actor') warnings.push('"role" solo aplica a un actor: se ignora');
    else fields.role = input.role;
  }
  if (kind === 'store') {
    const engineId = input.engine ? catalogId(DB_ENGINES, input.engine, findEngine) : undefined;
    if (input.engine && !engineId) warnings.push(`Motor "${input.engine}" fuera del catálogo: se guarda como engine: other`);
    fields.store = engineId
      ? { engine: engineId, type: findEngine(engineId)!.type }
      : input.engine
        ? { engine: 'other', customEngine: input.engine }
        : { engine: 'other' };
  } else if (input.engine) warnings.push('"engine" solo aplica a una base de datos (store): se ignora');
  if (kind === 'bus') {
    const brokerId = input.broker ? catalogId(MESSAGE_BROKERS, input.broker, findBroker) : undefined;
    if (input.broker && !brokerId) warnings.push(`Broker "${input.broker}" fuera del catálogo: se guarda como broker: other`);
    const bus: Record<string, unknown> = brokerId
      ? { broker: brokerId, type: findBroker(brokerId)!.type }
      : input.broker
        ? { broker: 'other', customBroker: input.broker }
        : { broker: 'other' };
    if (input.topics?.length) bus.topics = input.topics;
    fields.bus = bus;
  } else if (input.broker) warnings.push('"broker" solo aplica a un bus de mensajería: se ignora');
  if (kind === 'group') {
    const provider = (input.provider ?? 'other').toLowerCase();
    if (!(GROUP_PROVIDERS as readonly string[]).includes(provider)) {
      throw new WorkspaceError('invalid-field', `Proveedor inválido "${input.provider}": usá ${GROUP_PROVIDERS.join(', ')}`);
    }
    fields.group = input.region ? { provider: provider as GroupProvider, region: input.region } : { provider: provider as GroupProvider };
  } else if (kind === 'node') {
    const type = (input.nodeType ?? 'server').toLowerCase();
    if (!(NODE_TYPES as readonly string[]).includes(type)) {
      throw new WorkspaceError('invalid-field', `Tipo de nodo inválido "${input.nodeType}": usá ${NODE_TYPES.join(', ')}`);
    }
    const node: Record<string, unknown> = { type: type as NodeType };
    if (input.provider) node.provider = input.provider.toLowerCase();
    if (input.region) node.region = input.region;
    if (input.account) node.account = input.account;
    if (input.size) node.size = input.size;
    if (input.instances) node.instances = input.instances;
    if (input.vlan !== undefined) {
      if (!Number.isInteger(input.vlan) || input.vlan < 1 || input.vlan > 4094) throw new WorkspaceError('invalid-field', `VLAN inválida "${input.vlan}": es un número de 1 a 4094`);
      node.vlan = input.vlan;
    }
    if (input.gateway) node.gateway = input.gateway;
    fields.node = node;
  } else if (input.provider) warnings.push('"provider" solo aplica a un grupo o a un nodo de despliegue: se ignora');
  if (kind !== 'node' && (input.nodeType || input.account || input.size || input.instances)) {
    warnings.push('"nodeType", "account", "size" e "instances" solo aplican a un nodo de despliegue: se ignoran');
  }
  if (kind !== 'node' && (input.vlan !== undefined || input.gateway)) warnings.push('"vlan" y "gateway" solo aplican a un nodo de despliegue (una red o subred): se ignoran');
  if (kind === 'infra') {
    const type = (input.infraType ?? 'other').toLowerCase();
    if (!(INFRA_TYPES as readonly string[]).includes(type)) {
      throw new WorkspaceError('invalid-field', `Tipo de infraestructura inválido "${input.infraType}": usá ${INFRA_TYPES.join(', ')}`);
    }
    fields.infra = { type: type as InfraType };
  } else if (input.infraType) warnings.push('"infraType" solo aplica a infraestructura: se ignora');
  if (kind === 'instance') {
    if (!input.of) throw new WorkspaceError('invalid-field', 'Una instancia necesita "of": el container, store, bus o system que despliega');
    const target = resolveRef(elements, input.of, 'elemento');
    if (!(INSTANCE_OF_KINDS as readonly string[]).includes(target.kind)) {
      throw new WorkspaceError('invalid-field', `Una instancia despliega un container, store, bus o system; "${target.name}" es un ${target.kind}`);
    }
    fields.instance = input.replicas ? { of: target.id, replicas: input.replicas } : { of: target.id };
    // ID legible por ambiente (`web-app-qa`): el nombre suele repetir el del contenedor.
    if (!input.id) {
      const env = input.environments?.length === 1 ? input.environments[0] : undefined;
      fields.id = uniqueId(env ? `${target.id}-${env}` : `${target.id}-instancia`, (x) => !!model.elements[x]);
    }
  } else if (input.of || input.replicas) warnings.push('"of" y "replicas" solo aplican a una instancia: se ignoran');
  if (input.addresses?.length || input.resource) {
    if (kind === 'node' || kind === 'infra' || kind === 'instance') {
      if (input.addresses?.length) fields.addresses = input.addresses;
      if (input.resource) fields.resource = input.resource;
    } else warnings.push('"addresses" y "resource" solo aplican a elementos de despliegue (node, infra, instance): se ignoran');
  }

  if (input.interfaces?.length) {
    if (kind === 'node' || kind === 'infra') {
      const interfaces: NetworkInterface[] = [];
      for (const i of input.interfaces) {
        const network = resolveRef(elements, i.network, 'red');
        if (network.kind !== 'node') throw new WorkspaceError('invalid-field', `Una interfaz se conecta a una red (un nodo de despliegue); "${network.name}" es un ${network.kind}`);
        interfaces.push({ name: i.name?.trim() || nextInterfaceName(interfaces), network: network.id, ...(i.address ? { address: i.address } : {}), ...(i.gateway ? { gateway: i.gateway } : {}), ...(i.pending?.length ? { pending: cleanPending(i.pending) } : {}) });
      }
      fields.interfaces = interfaces;
    } else warnings.push('"interfaces" solo aplica a un nodo o a infraestructura (node, infra): se ignoran');
  }

  const view = input.view ? resolveRef(sortedValues(model.views), input.view, 'lienzo') : undefined;
  const created = createElementOp(model, { kind, name, fields: fields as Partial<Element>, view: view?.id });
  // Se aplica a un borrador para validar el elemento y su ubicación antes de tocar el disco.
  const draft = applyOp(model, created.op).model;
  // Lo que no cierra en sus interfaces (una IP fuera de la red, dos puertas de enlace) se avisa acá.
  if (fields.interfaces) for (const d of interfaceDiagnostics(draft)) if (d.entity?.id === created.id) warnings.push(d.message);
  if (!view) {
    const element = (created.op as Extract<Op, { type: 'element.add' }>).element;
    return { op: created.op, id: created.id, element, warnings };
  }
  const element = draft.elements[created.id]!;
  const problem = placementProblem(draft, view, element);
  if (problem) throw new WorkspaceError('invalid-placement', `${problem} ("${element.name}" en "${view.name}")`);
  const position = input.at ? { x: input.at.x, y: input.at.y } : freePositions(draft, view.id, [created.id])[created.id]!;
  const op = batch([created.op, { type: 'view.place', view: view.id, nodes: { [created.id]: position } }], `Agregar ${element.name}`);
  return { op, id: created.id, element, view: view.id, position, warnings };
}

/** Pendientes sin vacíos ni repetidos. */
const cleanPending = (items: readonly string[]) => [...new Set(items.map((t) => t.trim()).filter(Boolean))];

export interface ConnectInput {
  from: string;
  to: string;
  label?: string;
  description?: string;
  /** IDs del catálogo; cada uno puede traer sus puertos y su política (`dns:53`, `ssh:22=denied`, o `{ id, ports, policy }`). */
  protocols?: (string | ProtocolUse)[];
  ports?: number[];
  direction?: Direction;
  /** Política del flujo: allowed (por defecto), optional, disabled, conditional o denied. */
  policy?: Policy;
  /** Condición o motivo de la política. */
  when?: string;
  /** Lo que va en el otro sentido (de `to` hacia `from`): vuelve bidireccional la relación. */
  back?: { label?: string; protocols?: (string | ProtocolUse)[] };
  status?: Status;
  tags?: string[];
  /** Datos del flujo que todavía faltan definir (`Puerto por confirmar`). */
  pending?: string[];
  /** Identificadores visibles del flujo (`F-03`, `FW-0142`): van delante de la etiqueta. */
  refs?: string[];
  /** Amenazas identificadas sobre el flujo. */
  threats?: Threat[];
  /** Controles de seguridad que se aplican en el flujo. */
  controls?: Control[];
}

export interface ConnectPlan {
  /** `null` si ya estaban conectados y no hay nada que cambiar. */
  op: Op | null;
  /** created: nueva · bidirectional: existía al revés · updated: existía y se completó · exists: sin cambios. */
  result: 'created' | 'bidirectional' | 'updated' | 'exists';
  id: Id;
  from: Id;
  to: Id;
  warnings: string[];
  /** Protocolos sugeridos para el destino cuando no se indicó ninguno. */
  suggestions: string[];
}

/** IDs del catálogo de tecnologías (`Spring Boot` → `spring-boot`); lo desconocido queda tal cual. */
export function normalizeTechnologies(technologies: readonly string[], warnings: string[]): string[] {
  return technologies.map((t) => {
    const id = catalogId(TECHNOLOGIES, t, findTechnology);
    if (!id) warnings.push(`Tecnología "${t}" fuera del catálogo: se guarda tal cual`);
    return id ?? t;
  });
}

/**
 * Protocolos de una relación con los IDs del catálogo (`HTTPS` → `https`, `gRPC` → `grpc`). Cada uno
 * puede traer sus puertos pegados con dos puntos y separados con barra (`dns:53`, `ldap:389/636`) y,
 * después de un igual, su política cuando no es la de la relación: `syslog:514=disabled`, `ssh=denied`.
 * Al final, con numeral, los identificadores que son solo de ese protocolo: `https:443#FW-0142`.
 */
export function normalizeProtocols(protocols: readonly (string | ProtocolUse)[], warnings: string[]): (string | ProtocolUse)[] {
  return protocols.map((entry) => {
    const [head = '', ...tail] = typeof entry === 'string' ? entry.trim().split('#') : [];
    const refs = cleanPending(typeof entry === 'string' ? tail : (entry.refs ?? []));
    const [spec = '', mark] = typeof entry === 'string' ? head.split('=') : [];
    const text = typeof entry === 'string' ? /^(.+?):([\d/+]+)$/.exec(spec.trim()) : null;
    const name = typeof entry === 'string' ? (text ? text[1]! : spec.trim()) : entry.id;
    const ports = typeof entry === 'string' ? (text ? text[2]!.split(/[/+]/).filter(Boolean).map(Number) : []) : (entry.ports ?? []);
    const policy = typeof entry === 'string' ? mark?.trim().toLowerCase() : entry.policy;
    if (policy !== undefined && !(POLICIES as readonly string[]).includes(policy)) {
      throw new WorkspaceError('invalid-field', `Política inválida en "${name}": ${policy} (${POLICIES.join(', ')})`);
    }
    const when = typeof entry === 'string' ? undefined : entry.when;
    const bad = ports.filter((p) => !Number.isInteger(p) || p < 1 || p > 65535);
    if (bad.length) throw new WorkspaceError('invalid-field', `Puertos inválidos en "${name}": ${bad.join(', ')} (1 a 65535)`);
    const id = catalogId(PROTOCOLS, name, findProtocol);
    if (!id) warnings.push(`Protocolo "${name}" fuera del catálogo: se guarda tal cual`);
    const marked = policy && policy !== 'allowed' ? { policy: policy as Policy } : {};
    if (!ports.length && !('policy' in marked) && !when && !refs.length) return id ?? name;
    return { id: id ?? name, ...(ports.length ? { ports: [...new Set(ports)] } : {}), ...marked, ...(when ? { when } : {}), ...(refs.length ? { refs } : {}) };
  });
}

export function planConnect(model: Model, input: ConnectInput): ConnectPlan {
  const elements = sortedValues(model.elements);
  const from = resolveRef(elements, input.from, 'elemento').id;
  const to = resolveRef(elements, input.to, 'elemento').id;
  const warnings: string[] = [];
  const fields: Partial<Omit<Relation, 'id' | 'from' | 'to'>> = {};
  if (input.label) fields.label = input.label;
  if (input.description) fields.description = input.description;
  if (input.protocols?.length) fields.protocols = normalizeProtocols(input.protocols, warnings);
  if (input.ports?.length) {
    const bad = input.ports.filter((p) => !Number.isInteger(p) || p < 1 || p > 65535);
    if (bad.length) throw new WorkspaceError('invalid-field', `Puertos inválidos: ${bad.join(', ')} (1 a 65535)`);
    fields.ports = [...input.ports];
  }
  if (input.direction && input.direction !== 'outgoing') fields.direction = input.direction;
  if (input.policy && input.policy !== 'allowed') fields.policy = input.policy;
  if (input.when) fields.when = input.when;
  if (input.status) fields.status = input.status;
  if (input.tags?.length) fields.tags = input.tags;
  if (input.pending?.length) fields.pending = cleanPending(input.pending);
  if (input.refs?.length) fields.refs = cleanPending(input.refs);
  if (input.threats?.length) fields.threats = input.threats;
  if (input.controls?.length) fields.controls = input.controls;
  // Lo que va en el otro sentido: declararlo ya dice que la relación es de ida y vuelta.
  const returning: { label?: string; protocols?: (string | ProtocolUse)[] } = {};
  if (input.back?.label) returning.label = input.back.label;
  if (input.back?.protocols?.length) returning.protocols = normalizeProtocols(input.back.protocols, warnings);
  const hasReturn = Object.keys(returning).length > 0;
  if (hasReturn) fields.direction = 'bidirectional';
  const suggestions = fields.protocols ? [] : suggestProtocols(model.elements[to], '', 3).map((p) => p.id);

  const existing = relationBetween(model, from, to);
  if (hasReturn && (!existing || existing.from === from)) fields.back = relationBackWith(existing?.back, returning) ?? undefined;
  const connected = connectOp(model, from, to, fields);
  const base = { id: connected.id, from, to, warnings, suggestions };
  if (connected.kind === 'created') return { ...base, op: connected.op, result: 'created' };
  if (existing && existing.from === to) {
    // La relación ya existe al revés: lo indicado acá es su vuelta, y lo indicado como vuelta, su ida.
    const { label, protocols, ports, direction: _direction, ...rest } = fields;
    const back = relationBackWith(existing.back, { ...(label ? { label } : {}), ...(protocols ? { protocols } : {}), ...(ports ? { ports } : {}) });
    const patch: RelationPatch = { ...rest, ...returning };
    if (existing.direction !== 'bidirectional') patch.direction = 'bidirectional';
    if (back && JSON.stringify(back) !== JSON.stringify(existing.back ?? null)) patch.back = back;
    if (!Object.keys(patch).length) return { ...base, op: null, result: 'exists' };
    return { ...base, op: { type: 'relation.update', id: connected.id, patch }, result: connected.kind === 'bidirectional' ? 'bidirectional' : 'updated' };
  }
  if (!Object.keys(fields).length) return { ...base, op: null, result: 'exists' };
  return { ...base, op: { type: 'relation.update', id: connected.id, patch: fields }, result: 'updated' };
}

export interface PlacePlan {
  op: Op | null;
  view: Id;
  nodes: Record<Id, NodeLayout>;
  /** Elementos que ya estaban ubicados (sin posición nueva): no se mueven. */
  skipped: Id[];
}

/**
 * Ubica elementos en un lienzo. Con posición explícita los mueve; sin posición, los que ya
 * estaban quedan donde están y los nuevos van a un lugar libre.
 */
export function planPlace(model: Model, viewRef: string, ids: readonly string[], positions: Record<string, NodeLayout> = {}): PlacePlan {
  const view = resolveRef(sortedValues(model.views), viewRef, 'lienzo');
  const elements = sortedValues(model.elements);
  const nodes: Record<Id, NodeLayout> = {};
  const skipped: Id[] = [];
  const pending: Id[] = [];
  const refs = [...new Set([...ids, ...Object.keys(positions)])];
  for (const ref of refs) {
    const el = resolveRef(elements, ref, 'elemento');
    const problem = placementProblem(model, view, el);
    if (problem) throw new WorkspaceError('invalid-placement', `${problem} ("${el.name}" en "${view.name}")`);
    const at = positions[ref] ?? positions[el.id];
    if (at) nodes[el.id] = at;
    else if (view.nodes[el.id]) skipped.push(el.id);
    else pending.push(el.id);
  }
  Object.assign(nodes, freePositions(model, view.id, pending));
  return { op: Object.keys(nodes).length ? { type: 'view.place', view: view.id, nodes } : null, view: view.id, nodes, skipped };
}

export interface NoteInput {
  view: string;
  /** Nota existente a cambiar o quitar; sin valor, es una nota nueva. */
  id?: string;
  text?: string;
  /** Elemento del que habla: la nota queda anclada a él y se mueve con él. */
  on?: string;
  /** Posición absoluta en el lienzo; sin valor, un lugar libre. */
  at?: { x: number; y: number };
  tone?: string;
  width?: number;
  remove?: boolean;
}

export interface NotePlan {
  op: Op | null;
  view: Id;
  id: Id;
  result: 'created' | 'updated' | 'removed' | 'unchanged';
  note: ViewNote | null;
}

/**
 * Pone, cambia o quita una nota de un lienzo: un texto siempre a la vista, que también sale en la
 * exportación. Con `on`, queda anclada a ese elemento.
 */
export function planNote(model: Model, input: NoteInput): NotePlan {
  const view = resolveRef(sortedValues(model.views), input.view, 'lienzo');
  const prev = input.id ? view.notes?.[input.id] : undefined;
  if (input.remove) {
    if (!input.id) throw new WorkspaceError('invalid-note', 'Para quitar una nota hay que decir cuál (--id)');
    if (!prev) throw new WorkspaceError('not-found', `No existe la nota "${input.id}" en el lienzo "${view.name}"`);
    return { op: { type: 'view.note', view: view.id, id: input.id, note: null }, view: view.id, id: input.id, result: 'removed', note: null };
  }
  if (input.tone !== undefined && !(NOTE_TONES as readonly string[]).includes(input.tone)) {
    throw new WorkspaceError('invalid-note', `Tono inválido "${input.tone}": usá ${NOTE_TONES.join(', ')}`);
  }
  if (input.width !== undefined && !(input.width > 0)) throw new WorkspaceError('invalid-note', 'El ancho de la nota tiene que ser un número mayor que cero');
  const text = input.text?.trim() || prev?.text;
  if (!text) throw new WorkspaceError('invalid-note', 'Falta el texto de la nota');
  const id = input.id ?? nextNoteId(view);

  let element = prev?.element;
  if (input.on !== undefined) {
    const el = resolveRef(sortedValues(model.elements), input.on, 'elemento');
    if (!view.nodes[el.id]) throw new WorkspaceError('missing-node', `"${el.name}" no está en el lienzo "${view.name}": ubicalo primero (place) o dejá la nota suelta`);
    element = el.id;
  }
  const base: ViewNote = { x: 0, y: 0, ...prev, text };
  const tone = (input.tone ?? prev?.tone) as NoteTone | undefined;
  if (tone && tone !== 'neutral') base.tone = tone;
  else delete base.tone;
  if (input.width !== undefined) base.w = Math.round(input.width);
  // Dónde va: donde se pidió; si no, donde estaba; si es nueva (o cambia de elemento), un lugar libre.
  const moved = input.on !== undefined && element !== prev?.element;
  const at = input.at ?? (prev && !moved ? notePosition(view, prev) : freeNotePosition(model, view, base, element));
  const note = noteAt(view, base, at, element);
  const same = !!prev && JSON.stringify(Object.entries(prev).sort()) === JSON.stringify(Object.entries(note).sort());
  return { op: same ? null : { type: 'view.note', view: view.id, id, note }, view: view.id, id, result: same ? 'unchanged' : prev ? 'updated' : 'created', note };
}

export interface SecurityInput {
  /** Dónde cae: un elemento (ID o nombre) o una relación (su ID, `origen--destino`). */
  target: string;
  /** ID de la amenaza (`T-07`) o del control (`C-02`) en el modelado de amenazas. */
  id: string;
  title?: string;
  remove?: boolean;
}

export interface ThreatInput extends SecurityInput {
  severity?: string;
  /** IDs de los controles que la mitigan (reemplaza la lista; vacía, la deja sin controles). */
  controls?: string[];
}

export interface SecurityPlan<T> {
  op: Op | null;
  target: { type: 'element' | 'relation'; id: Id };
  /** Nombre legible de dónde cae: `Firewall perimetral`, `Sonda → Cajeros`. */
  name: string;
  id: string;
  result: 'created' | 'updated' | 'removed' | 'unchanged';
  value: T | null;
  warnings: string[];
}

type SecuredTarget = { type: 'element' | 'relation'; id: Id; name: string; threats: Threat[]; controls: Control[] };

/** El elemento o la relación del que se habla: primero por ID exacto, después un elemento por nombre. */
function resolveSecured(model: Model, ref: string): SecuredTarget {
  const rel = model.elements[ref] ? undefined : model.relations[ref];
  if (rel) {
    const name = `${model.elements[rel.from]?.name ?? rel.from} → ${model.elements[rel.to]?.name ?? rel.to}`;
    return { type: 'relation', id: rel.id, name, threats: [...(rel.threats ?? [])], controls: [...(rel.controls ?? [])] };
  }
  const el = resolveRef(sortedValues(model.elements), ref, 'elemento');
  return { type: 'element', id: el.id, name: el.name, threats: [...(el.threats ?? [])], controls: [...(el.controls ?? [])] };
}

function securedOp(target: SecuredTarget, field: 'threats' | 'controls', list: readonly unknown[]): Op {
  const patch = { [field]: list.length ? list : null };
  return target.type === 'element' ? { type: 'element.update', id: target.id, patch } : { type: 'relation.update', id: target.id, patch };
}

/**
 * Registra, cambia o quita una amenaza de un elemento o una relación (por su ID). Avisa si apunta a
 * un control que nadie declara y si queda alta o crítica sin control.
 */
export function planThreat(model: Model, input: ThreatInput): SecurityPlan<Threat> {
  const target = resolveSecured(model, input.target);
  const id = input.id.trim();
  if (!id) throw new WorkspaceError('invalid-field', 'Falta el ID de la amenaza (T-07)');
  const base = { target: { type: target.type, id: target.id }, name: target.name, id, warnings: [] as string[] };
  const at = target.threats.findIndex((t) => t.id === id);
  const prev = at >= 0 ? target.threats[at] : undefined;
  if (input.remove) {
    if (!prev) throw new WorkspaceError('not-found', `"${target.name}" no tiene la amenaza "${id}"`);
    return { ...base, op: securedOp(target, 'threats', target.threats.filter((_, i) => i !== at)), result: 'removed', value: null };
  }
  if (input.severity !== undefined && !(RISKS as readonly string[]).includes(input.severity)) {
    throw new WorkspaceError('invalid-field', `Severidad inválida "${input.severity}": usá ${RISKS.join(', ')}`);
  }
  const title = input.title?.trim() || prev?.title;
  if (!title) throw new WorkspaceError('invalid-field', 'Falta el título de la amenaza');
  const severity = (input.severity ?? prev?.severity) as Risk | undefined;
  const controls = input.controls ? cleanPending(input.controls) : (prev?.controls ?? []);
  const threat: Threat = { id, title, ...(severity ? { severity } : {}), ...(controls.length ? { controls } : {}) };
  const known = controlIndex(model);
  for (const c of controls) {
    if (!known.has(c)) base.warnings.push(`El control "${c}" todavía no está declarado: sumalo donde se aplica (aegon control <dónde> ${c} "<título>")`);
  }
  if ((severity === 'high' || severity === 'critical') && !controls.length) base.warnings.push(`La amenaza ${id} es ${severity === 'high' ? 'alta' : 'crítica'} y no tiene ningún control (--controls)`);
  if (prev && JSON.stringify(prev) === JSON.stringify(threat)) return { ...base, op: null, result: 'unchanged', value: threat };
  const next = prev ? target.threats.map((t, i) => (i === at ? threat : t)) : [...target.threats, threat];
  return { ...base, op: securedOp(target, 'threats', next), result: prev ? 'updated' : 'created', value: threat };
}

/** Declara, cambia o quita un control de seguridad en el elemento o la relación donde se aplica. */
export function planControl(model: Model, input: SecurityInput): SecurityPlan<Control> {
  const target = resolveSecured(model, input.target);
  const id = input.id.trim();
  if (!id) throw new WorkspaceError('invalid-field', 'Falta el ID del control (C-02)');
  const base = { target: { type: target.type, id: target.id }, name: target.name, id, warnings: [] as string[] };
  const at = target.controls.findIndex((c) => c.id === id);
  const prev = at >= 0 ? target.controls[at] : undefined;
  if (input.remove) {
    if (!prev) throw new WorkspaceError('not-found', `"${target.name}" no tiene el control "${id}"`);
    // Si era el único lugar donde estaba, las amenazas que lo apuntan quedan sin él.
    if ((controlIndex(model).get(id)?.length ?? 0) <= 1) {
      const orphaned = [...sortedValues(model.elements), ...sortedValues(model.relations)].flatMap((e) => (e.threats ?? []).filter((t) => t.controls?.includes(id)).map((t) => t.id));
      const ids = [...new Set(orphaned)];
      if (ids.length) base.warnings.push(`${ids.length === 1 ? `La amenaza ${ids[0]} apunta` : `Las amenazas ${ids.join(', ')} apuntan`} a "${id}", que deja de estar declarado`);
    }
    return { ...base, op: securedOp(target, 'controls', target.controls.filter((_, i) => i !== at)), result: 'removed', value: null };
  }
  // El mismo control puede aplicarse en varios lugares: sin título, toma el que ya tiene en otro.
  const title = input.title?.trim() || prev?.title || controlIndex(model).get(id)?.[0]?.control.title;
  if (!title) throw new WorkspaceError('invalid-field', 'Falta el título del control');
  const control: Control = { id, title };
  if (prev && prev.title === title) return { ...base, op: null, result: 'unchanged', value: control };
  const next = prev ? target.controls.map((c, i) => (i === at ? control : c)) : [...target.controls, control];
  return { ...base, op: securedOp(target, 'controls', next), result: prev ? 'updated' : 'created', value: control };
}

/** ELK en Node (`elkjs`): el mismo layout que la app, que lo corre en un Web Worker. */
async function runElkNode(graph: ElkGraphNode): Promise<ElkGraphNode> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  return (await new ELK().layout(graph as Parameters<InstanceType<typeof ELK>['layout']>[0])) as ElkGraphNode;
}

/**
 * Ordena un lienzo (o esos elementos) con ELK, igual que Shift+L en la app; si ELK falla, usa el
 * orden por capas del núcleo.
 */
export async function planLayout(model: Model, viewRef: string, ids?: readonly string[]): Promise<{ op: Op | null; view: Id; moved: number }> {
  const view = resolveRef(sortedValues(model.views), viewRef, 'lienzo');
  const elements = sortedValues(model.elements);
  const targets = ids?.map((r) => resolveRef(elements, r, 'elemento').id);
  let op: Op | null;
  try {
    op = await elkArrangeOp(model, view.id, runElkNode, targets);
  } catch {
    op = arrangeViewOp(model, view.id, targets);
  }
  if (!op || op.type !== 'view.place') return { op: null, view: view.id, moved: 0 };
  const moved = Object.entries(op.nodes).filter(([id, l]) => {
    const prev = view.nodes[id];
    return !prev || prev.x !== l.x || prev.y !== l.y || prev.w !== l.w || prev.h !== l.h;
  }).length;
  return { op: moved ? op : null, view: view.id, moved };
}
