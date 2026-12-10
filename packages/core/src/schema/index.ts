import { z } from 'zod';

/**
 * Esquemas del formato Aegon v2.
 *
 * Reglas generales:
 * - Los IDs son legibles (`payments-api`) e inmutables: renombrar un elemento no cambia su ID.
 * - Los campos opcionales con valor por defecto se omiten al serializar para mantener el YAML limpio.
 * - `extensions` guarda datos que Aegon todavía no modela (por ejemplo, de otras herramientas).
 */

export const SCHEMA_VERSION = 2;

/** Acepta slugs y también IDs generados por otras herramientas (pueden empezar con `-` o `_`). */
export const Id = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/, 'ID inválido: usá letras, números, ".", "_" o "-"');
export type Id = z.infer<typeof Id>;

export const ELEMENT_KINDS = ['actor', 'system', 'container', 'component', 'store', 'bus', 'group', 'node', 'infra', 'instance'] as const;
/** Tipos que solo existen en los lienzos de despliegue (dónde y cómo corre el software en cada ambiente). */
export const DEPLOYMENT_KINDS = ['node', 'infra', 'instance'] as const;
export const ElementKind = z.enum(ELEMENT_KINDS);
export type ElementKind = z.infer<typeof ElementKind>;

/**
 * Qué pasa con el elemento: `planned` es nuevo (todavía no existe), `live` ya existe, `changing`
 * existe y se modifica, `deprecated` se da de baja y `retired` ya no está.
 */
export const STATUSES = ['planned', 'live', 'changing', 'deprecated', 'retired'] as const;
export const Status = z.enum(STATUSES);
export type Status = z.infer<typeof Status>;

export const RISKS = ['low', 'medium', 'high', 'critical'] as const;
export const Risk = z.enum(RISKS);
export type Risk = z.infer<typeof Risk>;

export const Scope = z.enum(['internal', 'external']);
export type Scope = z.infer<typeof Scope>;

export const Link = z.object({
  url: z.string().min(1),
  label: z.string().optional(),
});
export type Link = z.infer<typeof Link>;

const Extensions = z.record(z.string(), z.unknown());
const Properties = z.record(z.string(), z.string());

/** Costo mensual estimado de un elemento en un ambiente (en la moneda del workspace). */
export const CostEntry = z.object({
  monthly: z.number().nonnegative(),
  /** Réplicas, instancias o nodos. */
  replicas: z.number().int().positive().optional(),
  /** Tamaño o SKU (ej. `m6i.large`, `db.r6g.xlarge`, `Standard_D4s_v5`). */
  sku: z.string().optional(),
  note: z.string().optional(),
});
export type CostEntry = z.infer<typeof CostEntry>;

/** Datos FinOps de un elemento. */
export const FinOps = z.object({
  /** Costo por ambiente (clave: ID de un ambiente del workspace). */
  costs: z.record(Id, CostEntry).optional(),
  /** Etiquetas de asignación de costos (`cost-center`, `project`, `owner`…). */
  tags: z.record(z.string(), z.string()).optional(),
});
export type FinOps = z.infer<typeof FinOps>;

/**
 * Datos que todavía no están definidos (`VLAN ID por confirmar`, `IP por asignar`): se ven en el
 * lienzo y se listan aparte, para no perderlos ni inventarlos.
 */
const Pending = z.array(z.string().min(1));

/**
 * Identificadores visibles de algo que vive fuera del modelo: el flujo de un modelado de amenazas
 * (`F-03`), una regla de firewall (`FW-0142`), un ticket. Van delante de la etiqueta de la flecha.
 */
const Refs = z.array(z.string().min(1).max(40));

/** Un control de seguridad, declarado donde se aplica (el firewall, la regla, el equipo). */
export const Control = z.object({
  /** ID del control en el modelado de amenazas (`C-02`). */
  id: z.string().min(1).max(40),
  title: z.string().min(1),
});
export type Control = z.infer<typeof Control>;

/** Una amenaza identificada sobre un elemento o una relación. */
export const Threat = z.object({
  /** ID de la amenaza en el modelado de amenazas (`T-07`). */
  id: z.string().min(1).max(40),
  title: z.string().min(1),
  severity: Risk.optional(),
  /** IDs de los controles que la mitigan: cada uno está en `controls` de algún elemento o relación. */
  controls: z.array(z.string().min(1)).optional(),
});
export type Threat = z.infer<typeof Threat>;

/** Zona de confianza de un nodo o un grupo (`Restringida`, `DMZ`): se ve en el título del marco. */
const Zone = z.string().min(1).max(60);

const baseElement = {
  id: Id,
  name: z.string().min(1),
  /** Descripción corta, visible en el nodo. */
  description: z.string().optional(),
  /** Documentación larga en Markdown. */
  docs: z.string().optional(),
  /** Padre en la jerarquía C4 (container → system, component → container, group → group). */
  parent: Id.optional(),
  /** Grupos (cloud, red, plataforma, on-prem) a los que pertenece el elemento. */
  groups: z.array(Id).optional(),
  /** Por defecto `internal`. */
  scope: Scope.optional(),
  /** Por defecto `live`. */
  status: Status.optional(),
  /** Datos de este elemento que todavía faltan definir. */
  pending: Pending.optional(),
  /** Amenazas identificadas sobre este elemento (del modelado de amenazas). */
  threats: z.array(Threat).optional(),
  /** Controles de seguridad que se aplican acá. */
  controls: z.array(Control).optional(),
  tags: z.array(z.string()).optional(),
  links: z.array(Link).optional(),
  owner: z.string().optional(),
  /** Ambientes donde está desplegado (IDs del workspace). Sin el campo: en todos. */
  environments: z.array(Id).optional(),
  finops: FinOps.optional(),
  properties: Properties.optional(),
  extensions: Extensions.optional(),
};

export const Actor = z.object({
  ...baseElement,
  kind: z.literal('actor'),
  /** Rol o persona (ej. "Cliente minorista", "Operador de soporte"). */
  role: z.string().optional(),
});
export type Actor = z.infer<typeof Actor>;

const softwareFields = {
  technology: z.array(z.string()).optional(),
  risk: Risk.optional(),
};

/** Datos para el simulador de carga. Todo es opcional: lo que falta se supone por tipo. */
export const LoadProfile = z.object({
  /** Pedidos por segundo que atiende una réplica. */
  capacity: z.number().positive().optional(),
});
export type LoadProfile = z.infer<typeof LoadProfile>;

export const System = z.object({
  ...baseElement,
  ...softwareFields,
  kind: z.literal('system'),
  load: LoadProfile.optional(),
});
export type System = z.infer<typeof System>;

export const CONTAINER_TYPES = [
  'web',
  'mobile',
  'desktop',
  'api',
  'service',
  'worker',
  'function',
  'other',
] as const;
export const ContainerType = z.enum(CONTAINER_TYPES);
export type ContainerType = z.infer<typeof ContainerType>;

export const Container = z.object({
  ...baseElement,
  ...softwareFields,
  kind: z.literal('container'),
  containerType: ContainerType.optional(),
  load: LoadProfile.optional(),
});
export type Container = z.infer<typeof Container>;

export const Component = z.object({
  ...baseElement,
  ...softwareFields,
  kind: z.literal('component'),
});
export type Component = z.infer<typeof Component>;

export const STORE_TYPES = [
  'relational',
  'document',
  'key-value',
  'cache',
  'search',
  'object',
  'graph',
  'time-series',
  'warehouse',
  'other',
] as const;
export const StoreType = z.enum(STORE_TYPES);
export type StoreType = z.infer<typeof StoreType>;

export const StoreDetails = z.object({
  /** ID del catálogo (`postgresql`, `mongodb`…) u `other`. */
  engine: z.string().min(1),
  /** Nombre del motor cuando `engine: other`. */
  customEngine: z.string().optional(),
  /** Ícono elegido para un motor personalizado (clave del registro de íconos). */
  customIcon: z.string().optional(),
  type: StoreType.optional(),
  version: z.string().optional(),
  /** Servicio administrado (ej. `aws-rds`, `cloud-sql`). */
  managed: z.string().optional(),
});
export type StoreDetails = z.infer<typeof StoreDetails>;

/** La tecnología de una base de datos es su motor (`store.engine`), no un lenguaje. */
export const Store = z.object({
  ...baseElement,
  kind: z.literal('store'),
  risk: Risk.optional(),
  store: StoreDetails,
  load: LoadProfile.optional(),
});
export type Store = z.infer<typeof Store>;

export const BUS_TYPES = ['queue', 'topic', 'stream', 'event-bus'] as const;
export const BusType = z.enum(BUS_TYPES);
export type BusType = z.infer<typeof BusType>;

export const BusDetails = z.object({
  /** ID del catálogo de brokers (`kafka`, `rabbitmq`, `sqs`…) u `other`. */
  broker: z.string().min(1),
  /** Nombre del broker cuando `broker: other`. */
  customBroker: z.string().optional(),
  customIcon: z.string().optional(),
  type: BusType.optional(),
  /** Tópicos, colas o streams relevantes para el diagrama. */
  topics: z.array(z.string()).optional(),
});
export type BusDetails = z.infer<typeof BusDetails>;

/** Bus de mensajería (Kafka, RabbitMQ, SQS…): un contenedor especializado en C4. */
export const Bus = z.object({
  ...baseElement,
  kind: z.literal('bus'),
  risk: Risk.optional(),
  bus: BusDetails,
  load: LoadProfile.optional(),
});
export type Bus = z.infer<typeof Bus>;

export const GROUP_PROVIDERS = [
  'aws',
  'gcp',
  'azure',
  'onprem',
  'network',
  'platform',
  'other',
] as const;
export const GroupProvider = z.enum(GROUP_PROVIDERS);
export type GroupProvider = z.infer<typeof GroupProvider>;

export const GroupDetails = z.object({
  provider: GroupProvider,
  region: z.string().optional(),
  account: z.string().optional(),
  cidr: z.string().optional(),
});
export type GroupDetails = z.infer<typeof GroupDetails>;

export const Group = z.object({
  ...baseElement,
  kind: z.literal('group'),
  group: GroupDetails,
  zone: Zone.optional(),
});
export type Group = z.infer<typeof Group>;

// -----------------------------------------------------------------------------------------------
// Despliegue (C4 deployment): nodos, infraestructura e instancias. Cada uno vale para los
// ambientes de `environments` (sin el campo, para todos).

/** Direcciones de red: IPs, CIDRs, hostnames o URLs (con puerto si hace falta). */
const Addresses = z.array(z.string().min(1));

export const NODE_TYPES = [
  'datacenter',
  'cloud',
  'region',
  'zone',
  'network',
  'subnet',
  'cluster',
  'namespace',
  'server',
  'vm',
  'runtime',
  'device',
  'other',
] as const;
export const NodeType = z.enum(NODE_TYPES);
export type NodeType = z.infer<typeof NodeType>;

export const NodeDetails = z.object({
  type: NodeType,
  /** Proveedor del catálogo (`aws`, `azure`, `gcp`, `onprem`, `openshift`…). */
  provider: z.string().optional(),
  region: z.string().optional(),
  /** Cuenta, suscripción o proyecto. */
  account: z.string().optional(),
  /** Tamaño o tipo de instancia (`m5.2xlarge`, `Standard_D4s_v5`). */
  size: z.string().optional(),
  /** Cantidad de nodos iguales (C4: "x N"). */
  instances: z.number().int().positive().optional(),
  /** Red o subred: ID de la VLAN (802.1Q). El CIDR va en `addresses`. */
  vlan: z.number().int().min(1).max(4094).optional(),
  /** Red o subred: su puerta de enlace por defecto. */
  gateway: z.string().min(1).optional(),
});
export type NodeDetails = z.infer<typeof NodeDetails>;

/**
 * Interfaz de red de un equipo: lo conecta a una red además de la que lo contiene (`parent`). Así
 * una VM, un servidor o un firewall puede estar en varias redes a la vez.
 */
export const NetworkInterface = z.object({
  /** Nombre corto (`eth0`, `ens192`, `port1`). */
  name: z.string().min(1).max(40),
  /** Red o subred (un nodo de despliegue) a la que está conectada. */
  network: Id,
  /** IP de la interfaz en esa red. */
  address: z.string().min(1).optional(),
  /** Puerta de enlace por la que sale. Sin el campo, la interfaz solo ve su red (tráfico lateral). */
  gateway: z.string().min(1).optional(),
  /** Datos de la interfaz que todavía faltan definir (`IP por asignar`). */
  pending: Pending.optional(),
});
export type NetworkInterface = z.infer<typeof NetworkInterface>;

const Interfaces = z.array(NetworkInterface);

/**
 * Nodo de despliegue: algo que ejecuta o aloja software (datacenter, nube, VPC, clúster,
 * namespace, servidor, VM…). Se anidan con `parent`.
 */
export const DeploymentNode = z.object({
  ...baseElement,
  kind: z.literal('node'),
  node: NodeDetails,
  zone: Zone.optional(),
  technology: z.array(z.string()).optional(),
  addresses: Addresses.optional(),
  /** Interfaces de red: una por cada red a la que está conectado el equipo. */
  interfaces: Interfaces.optional(),
  /** ID del recurso en el proveedor (`vpc-0a1b…`, `i-0123…`, ARN). */
  resource: z.string().optional(),
  risk: Risk.optional(),
});
export type DeploymentNode = z.infer<typeof DeploymentNode>;

/**
 * `gateway` es el de red (puerta de enlace, internet o transit gateway); el de APIs es
 * `api-gateway`. `bastion` es el salto de administración (jump host) y `pam`, la gestión de
 * accesos privilegiados.
 */
export const INFRA_TYPES = [
  'firewall',
  'load-balancer',
  'dns',
  'gateway',
  'api-gateway',
  'ingress',
  'egress',
  'nat',
  'vpn',
  'link',
  'security-group',
  'waf',
  'cdn',
  'proxy',
  'router',
  'bastion',
  'pam',
  'other',
] as const;
export const InfraType = z.enum(INFRA_TYPES);
export type InfraType = z.infer<typeof InfraType>;

/** Nodo de infraestructura: no ejecuta el software pero el tráfico pasa por él (firewall, DNS, balanceador…). */
export const InfraNode = z.object({
  ...baseElement,
  kind: z.literal('infra'),
  infra: z.object({ type: InfraType }),
  technology: z.array(z.string()).optional(),
  addresses: Addresses.optional(),
  /** Interfaces de red: una por cada red en la que tiene una pata (un firewall, un balanceador). */
  interfaces: Interfaces.optional(),
  resource: z.string().optional(),
  risk: Risk.optional(),
});
export type InfraNode = z.infer<typeof InfraNode>;

/** Tipos que se pueden instanciar en un nodo de despliegue. */
export const INSTANCE_OF_KINDS = ['container', 'store', 'bus', 'system'] as const;

/** Instancia de un contenedor (o base, bus o sistema) desplegada en un nodo. */
export const Instance = z.object({
  ...baseElement,
  kind: z.literal('instance'),
  instance: z.object({
    /** Elemento desplegado (container, store, bus o system). */
    of: Id,
    /** Réplicas (pods, procesos). */
    replicas: z.number().int().positive().optional(),
  }),
  addresses: Addresses.optional(),
  resource: z.string().optional(),
});
export type Instance = z.infer<typeof Instance>;

export const Element = z.discriminatedUnion('kind', [
  Actor,
  System,
  Container,
  Component,
  Store,
  Bus,
  Group,
  DeploymentNode,
  InfraNode,
  Instance,
]);
export type Element = z.infer<typeof Element>;
export type ElementOf<K extends ElementKind> = Extract<Element, { kind: K }>;

export const Direction = z.enum(['outgoing', 'bidirectional']);
export type Direction = z.infer<typeof Direction>;

const Port = z.number().int().min(1).max(65535);

/**
 * Política de un flujo: si el tráfico está abierto o no. `allowed` es lo normal y no se escribe;
 * `optional` puede abrirse o no; `disabled` existe pero está apagado; `conditional` vale solo
 * cuando se cumple `when`; `denied` tiene que estar bloqueado (una denegación obligatoria).
 */
export const POLICIES = ['allowed', 'optional', 'disabled', 'conditional', 'denied'] as const;
export const Policy = z.enum(POLICIES);
export type Policy = z.infer<typeof Policy>;

/**
 * Un protocolo de una relación con lo que hace falta decir de él: los puertos de destino por los
 * que va, si no es la de la relación, su política (`policy`, con `when` para la condición) y los
 * identificadores que son solo suyos (`refs`).
 */
export const ProtocolUse = z.object({
  id: z.string().min(1),
  ports: z.array(Port).min(1).optional(),
  policy: Policy.optional(),
  when: z.string().min(1).optional(),
  /** Identificadores de este protocolo en particular (la regla de firewall que lo abre). */
  refs: Refs.optional(),
});
export type ProtocolUse = z.infer<typeof ProtocolUse>;

const Protocols = z.array(z.union([z.string().min(1), ProtocolUse]));

/**
 * Lo que va en el otro sentido de una relación bidireccional (de `to` hacia `from`): su propia
 * etiqueta y sus protocolos, con los puertos por los que escucha `from`.
 */
export const RelationBack = z.object({
  label: z.string().optional(),
  protocols: Protocols.optional(),
  ports: z.array(Port).optional(),
});
export type RelationBack = z.infer<typeof RelationBack>;

export const Relation = z.object({
  id: Id,
  from: Id,
  to: Id,
  /** Identificadores visibles del flujo (`F-03`, `FW-0142`): van delante de la etiqueta. */
  refs: Refs.optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  /**
   * Protocolos de la comunicación (catálogo `PROTOCOLS`: `https`, `grpc`, `jdbc`, `kafka`…). Cada
   * uno es su ID o, para decir por qué puertos va, `{ id: dns, ports: [53] }`. En una relación
   * bidireccional son los de la ida (de `from` hacia `to`); los de la vuelta van en `back`.
   */
  protocols: Protocols.optional(),
  /** Puertos de destino que no están asignados a un protocolo (`443`, `8080`). */
  ports: z.array(Port).optional(),
  /** Solo en una relación bidireccional: etiqueta y protocolos del sentido contrario. */
  back: RelationBack.optional(),
  /**
   * Simulador de carga: llamadas al destino por cada pedido que atiende el origen. Por defecto 1
   * (cada pedido lo usa); 0.5 es uno de cada dos y 3 es tres llamadas por pedido.
   */
  calls: z.number().nonnegative().optional(),
  /** Por defecto `outgoing`. */
  direction: Direction.optional(),
  /**
   * Política del flujo (por defecto `allowed`). Vale para toda la relación; un protocolo puede
   * llevar la suya (`{ id: syslog, ports: [514], policy: disabled }`), que manda sobre esta.
   */
  policy: Policy.optional(),
  /** Condición o motivo de la política, en una frase ("Solo en la ventana de mantenimiento"). */
  when: z.string().min(1).optional(),
  status: Status.optional(),
  /** Datos del flujo que todavía faltan definir (`Puerto por confirmar`). */
  pending: Pending.optional(),
  /** Amenazas identificadas sobre este flujo. */
  threats: z.array(Threat).optional(),
  /** Controles de seguridad que se aplican en este flujo. */
  controls: z.array(Control).optional(),
  tags: z.array(z.string()).optional(),
  properties: Properties.optional(),
  extensions: Extensions.optional(),
});
export type Relation = z.infer<typeof Relation>;

/** Niveles C4 (contexto, contenedores, componentes) y el diagrama de despliegue de un ambiente. */
export const LEVELS = [1, 2, 3, 'deployment'] as const;
export const Level = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal('deployment')]);
export type Level = z.infer<typeof Level>;
export type C4Level = Exclude<Level, 'deployment'>;

export const NodeLayout = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive().optional(),
  h: z.number().positive().optional(),
});
export type NodeLayout = z.infer<typeof NodeLayout>;

/** Tono de una nota: sin valor, neutro (gris). */
export const NOTE_TONES = ['neutral', 'accent', 'ok', 'warn', 'danger', 'violet'] as const;
export const NoteTone = z.enum(NOTE_TONES);
export type NoteTone = z.infer<typeof NoteTone>;

/** Nota de un lienzo: un texto siempre a la vista, que también sale en la exportación. */
export const ViewNote = z.object({
  /**
   * Posición en el lienzo. Con `element`, es relativa a la esquina del elemento (la nota se mueve
   * con él); sin `element`, es absoluta.
   */
  x: z.number(),
  y: z.number(),
  /** Ancho; por defecto 220. El alto lo da el texto. */
  w: z.number().positive().optional(),
  element: Id.optional(),
  text: z.string().min(1),
  tone: NoteTone.optional(),
});
export type ViewNote = z.infer<typeof ViewNote>;

export const EdgeShape = z.enum(['curved', 'straight', 'step']);
export type EdgeShape = z.infer<typeof EdgeShape>;

/** Punto del lienzo (coordenadas absolutas, como las de los nodos). */
export const EdgePoint = z.object({ x: z.number(), y: z.number() });
export type EdgePoint = z.infer<typeof EdgePoint>;

export const EDGE_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export const EdgeSide = z.enum(EDGE_SIDES);
export type EdgeSide = z.infer<typeof EdgeSide>;

/**
 * Dónde toca una flecha a un elemento: el lado y la posición sobre ese lado, de 0 a 1 (de izquierda
 * a derecha o de arriba hacia abajo). Sin `at`, al medio.
 */
export const EdgeAnchor = z.object({ side: EdgeSide, at: z.number().min(0).max(1).optional() });
export type EdgeAnchor = z.infer<typeof EdgeAnchor>;

export const EdgeStyle = z.object({
  shape: EdgeShape.optional(),
  hidden: z.boolean().optional(),
  /** Punta fija en el origen: la flecha sale de ese lado en vez del que elige el lienzo. */
  from: EdgeAnchor.optional(),
  /** Punta fija en el destino. */
  to: EdgeAnchor.optional(),
  /**
   * Recorrido acomodado a mano: la flecha pasa por estos puntos, en orden, entre el origen y el
   * destino. Sin el campo, el lienzo la traza sola.
   */
  points: z.array(EdgePoint).max(32).optional(),
  /**
   * Etiqueta movida a mano: a qué altura del trazo va (0 = origen, 1 = destino). Sin el campo, la
   * ubica el lienzo donde no tape nada.
   */
  labelAt: z.number().min(0).max(1).optional(),
  /** Lo mismo para la etiqueta de la vuelta de una relación bidireccional. */
  backLabelAt: z.number().min(0).max(1).optional(),
});
export type EdgeStyle = z.infer<typeof EdgeStyle>;

export const View = z.object({
  id: Id,
  name: z.string().min(1),
  level: Level,
  /**
   * Elemento que se "abre": system en L2, container en L3. Vacío en L1. En despliegue, opcional:
   * el sistema cuyo despliegue se muestra.
   */
  scope: Id.optional(),
  /** Solo despliegue: ambiente que muestra (ID de un ambiente del workspace). */
  environment: Id.optional(),
  description: z.string().optional(),
  /** Posición (absoluta) de cada elemento ubicado en el lienzo, indexada por ID de elemento. */
  nodes: z.record(Id, NodeLayout),
  /** Estilo por relación (solo para las que se apartan del default). */
  edges: z.record(Id, EdgeStyle).optional(),
  /** Notas del lienzo: textos siempre a la vista, indexados por un ID propio del lienzo. */
  notes: z.record(Id, ViewNote).optional(),
  /**
   * Sistemas o contenedores que este lienzo muestra abiertos en el lugar: un marco con sus hijos
   * adentro. Así un mismo lienzo puede mostrar varios niveles C4 a la vez.
   */
  expanded: z.array(Id).optional(),
  /**
   * Disposición de lo que contiene un elemento cerrado, relativa a su esquina, para volver a
   * abrirlo como estaba. Clave: ID del elemento cerrado.
   */
  folded: z.record(Id, z.record(Id, NodeLayout)).optional(),
  extensions: Extensions.optional(),
});
export type View = z.infer<typeof View>;

/** Ambiente de despliegue (dev, qa, pre, prod…). El orden de la lista es el de la interfaz. */
export const Environment = z.object({
  id: Id,
  name: z.string().min(1),
});
export type Environment = z.infer<typeof Environment>;

export const FinOpsSettings = z.object({
  /** Moneda de los costos (código ISO 4217). Por defecto `USD`. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'Moneda inválida: usá un código ISO de tres letras (USD, EUR, ARS…)')
    .optional(),
  /** Claves de etiquetas FinOps que se sugieren al cargar costos. */
  tagKeys: z.array(z.string().min(1)).optional(),
  /** Presupuesto mensual por ambiente. */
  budgets: z.record(Id, z.number().nonnegative()).optional(),
});
export type FinOpsSettings = z.infer<typeof FinOpsSettings>;

export const WorkspaceMeta = z.object({
  schema: z.literal(SCHEMA_VERSION),
  id: Id,
  name: z.string().min(1),
  description: z.string().optional(),
  organization: z.string().optional(),
  architect: z.string().optional(),
  /** Código del documento o del cambio que lo motiva (ej. `ARQ-1024`, un ticket). */
  code: z.string().optional(),
  /** Versión del documento de arquitectura (`v1.9`). */
  version: z.string().optional(),
  /** Fecha de esa versión (ISO `AAAA-MM-DD`). */
  date: z.string().optional(),
  /** Lienzo que se abre por defecto. */
  defaultView: Id.optional(),
  /**
   * C4 estricto: avisa cuando un lienzo mezcla niveles (un componente en un lienzo de contexto).
   * Por defecto está apagado: cada lienzo puede mostrar lo que haga falta.
   */
  strictC4: z.boolean().optional(),
  environments: z.array(Environment).optional(),
  finops: FinOpsSettings.optional(),
  extensions: Extensions.optional(),
});
export type WorkspaceMeta = z.infer<typeof WorkspaceMeta>;

// -----------------------------------------------------------------------------------------------
// Flujos: secuencias de pasos sobre el modelo que se reproducen como presentación.

const stepBase = {
  /** Título corto (se muestra con el número del paso). */
  title: z.string().optional(),
  /** Detalle en Markdown: payload, endpoint, reglas… */
  description: z.string().optional(),
};

/** Un elemento le habla a otro (normalmente sobre una relación existente). */
export const MessageStep = z.object({
  ...stepBase,
  type: z.literal('message'),
  from: Id,
  to: Id,
  /** Relación que representa el mensaje; si falta, se busca la del par. */
  relation: Id.optional(),
});
/** Un elemento hace algo por su cuenta ("valida el token", "calcula el riesgo"). */
export const ProcessStep = z.object({ ...stepBase, type: z.literal('process'), element: Id });
/** Contexto sin elementos: una nota, un link, una aclaración. */
export const NoteStep = z.object({ ...stepBase, type: z.literal('note') });
/** Continúa en otro flujo (y vuelve al terminarlo). */
export const GotoStep = z.object({ ...stepBase, type: z.literal('goto'), flow: Id });

export const LeafStep = z.discriminatedUnion('type', [MessageStep, ProcessStep, NoteStep, GotoStep]);
export type LeafStep = z.infer<typeof LeafStep>;

export const FlowPath = z.object({
  name: z.string().min(1),
  steps: z.array(LeafStep),
});
export type FlowPath = z.infer<typeof FlowPath>;

/** Bifurcación: caminos alternativos (uno u otro) o paralelos (todos a la vez). */
export const PathsStep = z.object({
  ...stepBase,
  type: z.literal('paths'),
  mode: z.enum(['alternate', 'parallel']),
  paths: z.array(FlowPath).min(1),
});

export const FlowStep = z.discriminatedUnion('type', [MessageStep, ProcessStep, NoteStep, GotoStep, PathsStep]);
export type FlowStep = z.infer<typeof FlowStep>;
export type FlowStepType = FlowStep['type'];

export const Flow = z.object({
  id: Id,
  name: z.string().min(1),
  description: z.string().optional(),
  /** Lienzo donde se reproduce (los pasos con elementos de otro nivel abren el lienzo que los muestra). */
  view: Id.optional(),
  steps: z.array(FlowStep),
  extensions: Extensions.optional(),
});
export type Flow = z.infer<typeof Flow>;

// -----------------------------------------------------------------------------------------------
// Comentarios flotantes sobre un lienzo.

export const COMMENT_ICONS = ['message', 'info', 'question', 'warning', 'idea', 'check', 'flag', 'bug', 'lock', 'star'] as const;
export const CommentIcon = z.enum(COMMENT_ICONS);
export type CommentIcon = z.infer<typeof CommentIcon>;

export const COMMENT_COLORS = ['accent', 'ok', 'warn', 'danger', 'violet', 'neutral'] as const;
export const CommentColor = z.enum(COMMENT_COLORS);
export type CommentColor = z.infer<typeof CommentColor>;

export const CommentReply = z.object({
  author: z.string().min(1),
  /** Fecha ISO 8601. */
  at: z.string().min(1),
  body: z.string().min(1),
});
export type CommentReply = z.infer<typeof CommentReply>;

export const Comment = z.object({
  id: Id,
  view: Id,
  /**
   * Posición en el lienzo. Con `element`, es relativa a la esquina del elemento (el comentario se
   * mueve con él); sin `element`, es absoluta.
   */
  x: z.number(),
  y: z.number(),
  element: Id.optional(),
  /** Por defecto `message`. */
  icon: CommentIcon.optional(),
  /** Por defecto `accent`. */
  color: CommentColor.optional(),
  title: z.string().optional(),
  body: z.string().min(1),
  author: z.string().min(1),
  at: z.string().min(1),
  /** Última edición del texto (ISO 8601). */
  edited: z.string().optional(),
  resolved: z.boolean().optional(),
  replies: z.array(CommentReply).optional(),
});
export type Comment = z.infer<typeof Comment>;

/** Esquemas exportados como JSON Schema (para agentes de IA y editores YAML). */
export const jsonSchemas = {
  workspace: WorkspaceMeta,
  element: Element,
  relation: Relation,
  view: View,
  flow: Flow,
  comment: Comment,
} as const;
