import {
  COMMENT_COLORS,
  COMMENT_ICONS,
  CONTAINER_TYPE_LABEL,
  CONTAINER_TYPES,
  DB_ENGINES,
  ELEMENT_KINDS,
  EXPORT_FORMATS,
  GROUP_PROVIDER_CATALOG,
  INFRA_TYPE_LABEL,
  INFRA_TYPES,
  KIND_LABEL,
  NODE_PROVIDER_CATALOG,
  NODE_TYPE_LABEL,
  NODE_TYPES,
  MESSAGE_BROKERS,
  OpError,
  PROTOCOLS,
  NOTE_TONES,
  POLICIES,
  RISKS,
  STATUSES,
  TECHNOLOGIES,
  analyzeModel,
  isProductionEnvironment,
  simulateLoad,
  ancestorsOf,
  childViewOf,
  childrenOf,
  allViewEdges,
  createViewOp,
  deploymentViewName,
  diffModels,
  ensureChildViewOp,
  exportModel,
  flowToText,
  indexOf,
  placeableElements,
  relationBack,
  relationRefs,
  relationsOf,
  searchCatalog,
  sortedValues,
  suggestProtocols,
  viewsContaining,
  type CatalogItem,
  type CommentColor,
  type CommentIcon,
  type Element,
  type ElementPatch,
  type Model,
  type Op,
  type Relation,
  type RelationPatch,
  type WorkspacePatch,
  fitFramesOp,
} from '@aegon/core';
import {
  WorkspaceError,
  commentBrief,
  findComment,
  findFlow,
  flowBrief,
  flowDetail,
  listComments,
  normalizeProtocols,
  normalizeTechnologies,
  numberedStepAt,
  numberedSteps,
  planAddComment,
  planAddElement,
  planAddFlowStep,
  planConnect,
  planControl,
  planCreateFlow,
  planDeleteFlow,
  planLayout,
  planNote,
  planPlace,
  planReplyComment,
  planThreat,
  planResolveComment,
  planUpdateFlow,
  type CommentStatus,
  type StepInput,
  type Workspace,
} from '@aegon/cli';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Session } from './session.ts';

/**
 * Herramientas del servidor MCP: lectura (list/get), una por operación del modelo
 * (add/update/remove, connect, place, create_child_view…), validate y analyze. Toda escritura
 * pasa por `applyOp` (que valida) y se guarda en disco con `planWrite`.
 */

// ---------------------------------------------------------------------------------------------
// Esquemas comunes

const ref = (what: string) => z.string().min(1).describe(`ID (o nombre exacto) del ${what}`);
const position = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive().optional(),
  h: z.number().positive().optional(),
});
const kind = z.enum(ELEMENT_KINDS);
const status = z.enum(STATUSES);
const risk = z.enum(RISKS);
const patch = z.record(z.string(), z.unknown());
const pending = z
  .array(z.string().min(1))
  .describe('Datos que todavía faltan definir, uno por texto: ["VLAN ID por confirmar"]. Lo que la fuente no dice no se inventa: se marca acá. Se ve en el lienzo (ámbar, con un reloj) y lo lista `analyze`');
const refs = z
  .array(z.string().min(1).max(40))
  .describe('Identificadores visibles de algo de afuera del modelo: el flujo del modelado de amenazas ("F-03"), la regla de firewall ("FW-0142"), un ticket. El lienzo los muestra delante de la etiqueta de la flecha');
const threats = z
  .array(z.object({ id: z.string().min(1).max(40), title: z.string().min(1), severity: z.enum(RISKS).optional(), controls: z.array(z.string().min(1)).optional() }))
  .describe('Amenazas del modelado de amenazas que caen acá: [{ id: "T-07", title, severity: low|medium|high|critical, controls: ["C-02"] }]. `controls` son IDs de controles declarados en `controls` de cualquier elemento o relación');
const controls = z
  .array(z.object({ id: z.string().min(1).max(40), title: z.string().min(1) }))
  .describe('Controles de seguridad que se aplican acá: [{ id: "C-02", title }]. Se declaran donde se aplican (el firewall, la regla, el equipo); las amenazas los apuntan por ID');
const policy = z.enum(POLICIES).describe('Política del flujo: allowed (por defecto), optional (puede abrirse o no), disabled (existe, está apagado), conditional (vale si se cumple `when`), denied (tiene que estar bloqueado)');
/** Un protocolo: su ID, o el ID con sus puertos y, si no es la de la relación, su política. */
const protocolEntry = z.union([
  z.string(),
  z.object({
    id: z.string().min(1),
    ports: z.array(z.number().int().min(1).max(65535)).min(1).optional(),
    policy: policy.optional(),
    when: z.string().optional(),
    refs: z.array(z.string().min(1).max(40)).optional().describe('Identificadores que son solo de este protocolo (la regla de firewall que lo abre): ["FW-0142"]'),
  }),
]);

const leafStepShape = {
  type: z.enum(['message', 'process', 'note', 'goto']),
  title: z.string().optional().describe('Título corto. Sin título, un message muestra la etiqueta de su relación'),
  description: z.string().optional().describe('Detalle en Markdown: payload, endpoint, reglas…'),
  from: z.string().optional().describe('message: elemento que envía (ID o nombre)'),
  to: z.string().optional().describe('message: elemento que recibe (ID o nombre)'),
  relation: z.string().optional().describe('message: ID de la relación que lo representa (por defecto, la que une al par)'),
  element: z.string().optional().describe('process: elemento que hace el trabajo'),
  flow: z.string().optional().describe('goto: flujo en el que continúa (ID o nombre)'),
};
const leafStep = z.object(leafStepShape);
const stepShape = {
  ...leafStepShape,
  type: z
    .enum(['message', 'process', 'note', 'goto', 'paths'])
    .describe('message: un elemento le habla a otro · process: un elemento hace algo · note: contexto · goto: sigue en otro flujo · paths: bifurcación'),
  mode: z.enum(['alternate', 'parallel']).optional().describe('paths: alternate (uno u otro, por defecto) o parallel (a la vez)'),
  paths: z
    .array(z.union([z.string().min(1), z.object({ name: z.string().min(1), steps: z.array(leafStep).optional() })]))
    .optional()
    .describe('paths: los caminos, por nombre ("Aprobada") o con sus pasos ({"name": "Aprobada", "steps": [...]}). Un camino no contiene otra bifurcación'),
};
const step = z.object(stepShape);
const commentStatus = z.enum(['open', 'resolved', 'all']);
const DEFAULT_AUTHOR = 'Agente de IA';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

// ---------------------------------------------------------------------------------------------
// Resultados

function ok(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown): CallToolResult {
  const text =
    err instanceof OpError || err instanceof WorkspaceError
      ? `${err.message} [${err.code}]`
      : `Error inesperado: ${err instanceof Error ? err.message : String(err)}`;
  return { isError: true, content: [{ type: 'text', text }] };
}

const files = (plan: { writes: ReadonlyMap<string, string>; deletes: readonly string[] }) => ({
  written: [...plan.writes.keys()].sort(),
  deleted: [...plan.deletes],
});

// ---------------------------------------------------------------------------------------------
// Vistas compactas del modelo (lo justo para que el agente decida, sin volcar todo)

function brief(el: Element) {
  const out: Record<string, unknown> = { id: el.id, kind: el.kind, name: el.name };
  if (el.parent) out.parent = el.parent;
  if (el.description) out.description = el.description;
  if ('technology' in el && el.technology?.length) out.technology = el.technology;
  if (el.kind === 'store') out.engine = el.store.engine;
  if (el.kind === 'bus') out.broker = el.bus.broker;
  if (el.kind === 'group') out.provider = el.group.provider;
  if (el.scope === 'external') out.external = true;
  if (el.status && el.status !== 'live') out.status = el.status;
  if ('risk' in el && el.risk) out.risk = el.risk;
  if ((el.kind === 'node' || el.kind === 'group') && el.zone) out.zone = el.zone;
  if (el.threats?.length) out.threats = el.threats.map((t) => t.id);
  if (el.controls?.length) out.controls = el.controls.map((c) => c.id);
  return out;
}

function relationBrief(model: Model, rel: Relation) {
  const out: Record<string, unknown> = {
    id: rel.id,
    from: rel.from,
    to: rel.to,
    name: `${model.elements[rel.from]?.name ?? rel.from} → ${model.elements[rel.to]?.name ?? rel.to}`,
  };
  const visible = relationRefs(rel);
  if (visible.length) out.refs = visible;
  if (rel.label) out.label = rel.label;
  if (rel.protocols?.length) out.protocols = rel.protocols;
  if (rel.threats?.length) out.threats = rel.threats.map((t) => t.id);
  if (rel.controls?.length) out.controls = rel.controls.map((c) => c.id);
  if (rel.direction === 'bidirectional') out.bidirectional = true;
  const back = relationBack(rel);
  if (back) out.back = back;
  if (rel.status && rel.status !== 'live') out.status = rel.status;
  return out;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();


// ---------------------------------------------------------------------------------------------

export function registerTools(server: McpServer, session: Session): void {
  /** Envuelve un handler: workspace recién leído, resultado en JSON y errores como isError. */
  const handler = <A>(fn: (ws: Workspace, args: A) => unknown) => async (args: A) => {
    try {
      return ok(await session.run((ws) => fn(ws, args)));
    } catch (err) {
      return fail(err);
    }
  };
  const read = handler;
  const write = handler;

  /** Aplica una op y arma la respuesta común de las escrituras. */
  const apply = async (ws: Workspace, op: Op, summary: string, extra: Record<string, unknown> = {}) => {
    const { plan } = await ws.apply(op);
    return { ok: true, summary, ...extra, ...files(plan) };
  };

  // ----- Lectura ------------------------------------------------------------------------------

  server.registerTool(
    'get_workspace',
    {
      title: 'Resumen del workspace',
      description:
        'Nombre, carpeta, formato y conteos del workspace (elementos, relaciones, lienzos, flujos y comentarios), con la lista de lienzos (L1 contexto, L2 contenedores, L3 componentes). Empezá por acá.',
      inputSchema: z.object({}),
      annotations: READ,
    },
    read((ws) => {
      const m = ws.model;
      const byKind: Record<string, number> = {};
      for (const el of Object.values(m.elements)) byKind[el.kind] = (byKind[el.kind] ?? 0) + 1;
      const comments = Object.values(m.comments ?? {});
      return {
        workspace: m.workspace,
        root: ws.root,
        counts: {
          elements: Object.keys(m.elements).length,
          relations: Object.keys(m.relations).length,
          views: Object.keys(m.views).length,
          flows: Object.keys(m.flows ?? {}).length,
          comments: comments.length,
          openComments: comments.filter((c) => !c.resolved).length,
          byKind,
        },
        views: sortedValues(m.views).map((v) => ({ id: v.id, name: v.name, level: v.level, scope: v.scope, nodes: Object.keys(v.nodes).length })),
        diagnostics: { errors: ws.diagnostics.filter((d) => d.severity === 'error').length, warnings: ws.diagnostics.filter((d) => d.severity === 'warning').length },
      };
    }),
  );

  server.registerTool(
    'list_elements',
    {
      title: 'Listar elementos',
      description: 'Elementos del modelo (resumen). Filtros opcionales por tipo, padre, lienzo o texto.',
      inputSchema: z.object({
        kind: kind.optional().describe('actor, system, container, component, store (base de datos), bus (mensajería) o group'),
        parent: z.string().optional().describe('Solo hijos directos de este elemento (ID). "" = solo raíces'),
        view: z.string().optional().describe('Solo los ubicados en este lienzo (ID)'),
        query: z.string().optional().describe('Texto a buscar en ID, nombre o descripción'),
        limit: z.number().int().positive().max(1000).optional().describe('Máximo de resultados (por defecto 200)'),
      }),
      annotations: READ,
    },
    read((ws, args: { kind?: Element['kind']; parent?: string; view?: string; query?: string; limit?: number }) => {
      const m = ws.model;
      let items = sortedValues(m.elements);
      if (args.kind) items = items.filter((el) => el.kind === args.kind);
      if (args.parent !== undefined) {
        const parent = args.parent === '' ? undefined : ws.element(args.parent).id;
        items = items.filter((el) => el.parent === parent);
      }
      if (args.view) {
        const view = ws.view(args.view);
        items = items.filter((el) => view.nodes[el.id]);
      }
      if (args.query) {
        const q = norm(args.query);
        items = items.filter((el) => norm(`${el.id} ${el.name} ${el.description ?? ''}`).includes(q));
      }
      const limit = args.limit ?? 200;
      return { total: items.length, truncated: items.length > limit, elements: items.slice(0, limit).map(brief) };
    }),
  );

  server.registerTool(
    'get_element',
    {
      title: 'Ver elemento',
      description: 'Un elemento completo con sus ancestros, hijos, relaciones entrantes/salientes, lienzos donde aparece y su lienzo de detalle (L2/L3) si existe.',
      inputSchema: z.object({ id: ref('elemento') }),
      annotations: READ,
    },
    read((ws, args: { id: string }) => {
      const m = ws.model;
      const el = ws.element(args.id);
      const rels = relationsOf(m, el.id);
      return {
        element: el,
        ancestors: ancestorsOf(m, el.id).map(brief),
        children: childrenOf(m, el.id).map(brief),
        members: el.kind === 'group' ? (indexOf(m).membersOf.get(el.id) ?? []) : undefined,
        relations: { outgoing: rels.outgoing.map((r) => relationBrief(m, r)), incoming: rels.incoming.map((r) => relationBrief(m, r)) },
        views: viewsContaining(m, el.id).map((v) => ({ id: v.id, name: v.name, level: v.level })),
        childView: childViewOf(m, el.id)?.id ?? null,
        file: ws.fileOf('element', el.id) ?? null,
      };
    }),
  );

  server.registerTool(
    'list_relations',
    {
      title: 'Listar relaciones',
      description: 'Relaciones del modelo. Filtros opcionales: las de un elemento, por origen/destino, la que lleva un identificador visible (`ref`: "FW-0142") o solo las que no declaran protocolos.',
      inputSchema: z.object({
        element: z.string().optional().describe('Relaciones que entran o salen de este elemento'),
        from: z.string().optional(),
        to: z.string().optional(),
        ref: z.string().optional().describe('Identificador visible del flujo o de uno de sus protocolos (F-03, FW-0142)'),
        withoutProtocols: z.boolean().optional().describe('Solo las que no tienen protocols'),
      }),
      annotations: READ,
    },
    read((ws, args: { element?: string; from?: string; to?: string; ref?: string; withoutProtocols?: boolean }) => {
      const m = ws.model;
      let items = sortedValues(m.relations);
      if (args.element) {
        const id = ws.element(args.element).id;
        items = items.filter((r) => r.from === id || r.to === id);
      }
      if (args.from) {
        const id = ws.element(args.from).id;
        items = items.filter((r) => r.from === id);
      }
      if (args.to) {
        const id = ws.element(args.to).id;
        items = items.filter((r) => r.to === id);
      }
      if (args.ref) {
        const wanted = norm(args.ref);
        items = items.filter((r) => relationRefs(r).some((x) => norm(x) === wanted));
      }
      if (args.withoutProtocols) items = items.filter((r) => !r.protocols?.length);
      return { total: items.length, relations: items.map((r) => relationBrief(m, r)) };
    }),
  );

  server.registerTool(
    'get_relation',
    {
      title: 'Ver relación',
      description: 'Una relación completa, con los nombres de sus extremos.',
      inputSchema: z.object({ id: z.string().min(1).describe('ID de la relación (ej. "web-app--api-gateway")') }),
      annotations: READ,
    },
    read((ws, args: { id: string }) => {
      const rel = ws.model.relations[args.id];
      if (!rel) throw new WorkspaceError('not-found', `No existe la relación "${args.id}"`);
      return { relation: rel, from: brief(ws.model.elements[rel.from]!), to: brief(ws.model.elements[rel.to]!), file: ws.fileOf('relation', rel.id) ?? null };
    }),
  );

  server.registerTool(
    'list_views',
    {
      title: 'Listar lienzos',
      description: 'Lienzos (diagramas): nivel 1 = contexto, 2 = contenedores de un sistema, 3 = componentes de un contenedor.',
      inputSchema: z.object({}),
      annotations: READ,
    },
    read((ws) => ({
      defaultView: ws.model.workspace.defaultView ?? null,
      views: sortedValues(ws.model.views).map((v) => ({
        id: v.id,
        name: v.name,
        level: v.level,
        scope: v.scope ?? null,
        description: v.description,
        nodes: Object.keys(v.nodes).length,
      })),
    })),
  );

  server.registerTool(
    'get_view',
    {
      title: 'Ver lienzo',
      description:
        'Un lienzo: nodos ubicados (con posición y tamaño), relaciones visibles (las implícitas se dibujan entre ancestros), notas (textos a la vista en el diagrama) y elementos que todavía se pueden ubicar.',
      inputSchema: z.object({ id: ref('lienzo') }),
      annotations: READ,
    },
    read((ws, args: { id: string }) => {
      const m = ws.model;
      const view = ws.view(args.id);
      const placeable = placeableElements(m, view);
      return {
        view: { id: view.id, name: view.name, level: view.level, scope: view.scope ?? null, ...(view.environment ? { environment: view.environment } : {}), description: view.description },
        nodes: Object.entries(view.nodes)
          .filter(([id]) => m.elements[id])
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, l]) => ({ ...brief(m.elements[id]!), x: l.x, y: l.y, ...(l.w ? { w: l.w } : {}), ...(l.h ? { h: l.h } : {}) })),
        edges: allViewEdges(m, view).map((e) => ({
          from: e.from,
          to: e.to,
          relations: e.relations.map((r) => r.id),
          label: e.relations.map((r) => r.label).filter(Boolean).join(' / ') || undefined,
          ...(e.implied ? { implied: true } : {}),
          ...(e.projected ? { projected: true } : {}),
          ...(e.bidirectional ? { bidirectional: true } : {}),
        })),
        ...(view.notes ? { notes: Object.entries(view.notes).sort(([a], [b]) => a.localeCompare(b)).map(([id, n]) => ({ id, ...n })) } : {}),
        placeable: { total: placeable.length, elements: placeable.slice(0, 50).map((el) => ({ id: el.id, kind: el.kind, name: el.name })) },
      };
    }),
  );

  server.registerTool(
    'search_catalog',
    {
      title: 'Buscar en los catálogos',
      description:
        'IDs válidos para technology (tecnologías), store.engine (motores de base de datos), bus.broker (brokers), protocols (protocolos), group.provider (providers), node.provider (nodeProviders), node.type (nodeTypes) e infra.type (infraTypes). Con catalog=protocols y `target`, ordena los protocolos según el destino (JDBC hacia PostgreSQL, Kafka hacia un bus Kafka…).',
      inputSchema: z.object({
        catalog: z.enum(['technologies', 'engines', 'brokers', 'protocols', 'providers', 'containerTypes', 'nodeProviders', 'nodeTypes', 'infraTypes']),
        query: z.string().optional().describe('Texto a buscar (nombre, ID o palabra clave)'),
        target: z.string().optional().describe('Solo protocols: elemento destino de la relación'),
        limit: z.number().int().positive().max(100).optional(),
      }),
      annotations: READ,
    },
    read((ws, args: { catalog: string; query?: string; target?: string; limit?: number }) => {
      const limit = args.limit ?? 20;
      const pick = <T extends CatalogItem>(items: readonly T[], extra: (i: T) => Record<string, unknown> = () => ({})) =>
        searchCatalog(items, args.query ?? '', limit).map((i) => ({ id: i.id, name: i.name, ...extra(i) }));
      switch (args.catalog) {
        case 'technologies':
          return pick(TECHNOLOGIES, (t) => ({ category: t.category }));
        case 'engines':
          return pick(DB_ENGINES, (e) => ({ type: e.type }));
        case 'brokers':
          return pick(MESSAGE_BROKERS, (b) => ({ type: b.type, protocol: b.protocol }));
        case 'protocols': {
          const target = args.target ? ws.element(args.target) : undefined;
          const items = target ? suggestProtocols(target, args.query ?? '', limit) : searchCatalog(PROTOCOLS, args.query ?? '', limit);
          return items.map((p) => ({ id: p.id, name: p.name, group: p.group }));
        }
        case 'providers':
          return pick(GROUP_PROVIDER_CATALOG);
        case 'nodeProviders':
          return pick(NODE_PROVIDER_CATALOG);
        case 'nodeTypes':
          return NODE_TYPES.map((t) => ({ id: t, name: NODE_TYPE_LABEL[t] }));
        case 'infraTypes':
          return INFRA_TYPES.map((t) => ({ id: t, name: INFRA_TYPE_LABEL[t] }));
        default:
          return CONTAINER_TYPES.map((t) => ({ id: t, name: CONTAINER_TYPE_LABEL[t] }));
      }
    }),
  );

  server.registerTool(
    'validate',
    {
      title: 'Validar',
      description: 'Valida el workspace: sintaxis y esquema de los YAML, referencias rotas y reglas C4. ok=false si hay errores.',
      inputSchema: z.object({ includeInfo: z.boolean().optional().describe('Incluir diagnósticos informativos (elementos fuera de todo lienzo)') }),
      annotations: READ,
    },
    read((ws, args: { includeInfo?: boolean }) => {
      const diagnostics = ws.validate({ info: !!args.includeInfo });
      const errors = diagnostics.filter((d) => d.severity === 'error').length;
      return { ok: errors === 0, errors, warnings: diagnostics.filter((d) => d.severity === 'warning').length, diagnostics };
    }),
  );

  server.registerTool(
    'analyze',
    {
      title: 'Analizar',
      description:
        'Análisis de calidad: huérfanos (sin relaciones), ciclos de dependencias, violaciones C4, relaciones sin protocolo (con sugerencias), hotspots de riesgo (riesgo alto/crítico, deprecados en uso, mucha dependencia), `pending`: los datos que el modelo marca como pendientes de definir, con el elemento, la interfaz o la relación a la que le faltan, y `threats`: las amenazas del modelado de amenazas, cada una con dónde cae, los controles que la mitigan y si está abierta (alta o crítica sin control).',
      inputSchema: z.object({ hotspotLimit: z.number().int().positive().max(100).optional() }),
      annotations: READ,
    },
    read((ws, args: { hotspotLimit?: number }) => analyzeModel(ws.model, { hotspotLimit: args.hotspotLimit ?? 10 })),
  );

  server.registerTool(
    'simulate',
    {
      title: 'Simular carga',
      description:
        'Simula carga: reparte el tráfico que entra (pedidos por segundo) por las relaciones del modelo y lo compara con lo que aguanta cada parte (capacidad por réplica × réplicas del ambiente). Devuelve el uso de cada parte, qué se satura (saturated), a quién frena (affectedBy), lo que se acumula por un bus (backlog) y hasta cuánto aguanta (limit, failureLimit). Es un modelo, no una medición: las capacidades sin cargar se suponen por tipo (assumed) y notes dice qué se supuso.',
      inputSchema: z.object({
        rps: z.number().nonnegative().describe('Pedidos por segundo que entran, en total'),
        environment: z.string().optional().describe('Ambiente del que salen las réplicas (por defecto, el productivo)'),
        system: z.string().optional().describe('ID o nombre del sistema a simular (por defecto, todo el modelo)'),
      }),
      annotations: READ,
    },
    read((ws, args: { rps: number; environment?: string; system?: string }) => {
      const environments = ws.model.workspace.environments ?? [];
      if (args.environment && !environments.some((e) => e.id === args.environment)) {
        throw new WorkspaceError('not-found', `No existe el ambiente "${args.environment}"`);
      }
      const environment = args.environment ?? environments.find((e) => isProductionEnvironment(ws.model, e.id))?.id;
      const scope = args.system ? ws.element(args.system) : undefined;
      if (scope && scope.kind !== 'system') throw new WorkspaceError('invalid-scope', `"${scope.name}" no es un sistema`);
      const result = simulateLoad(ws.model, { rps: args.rps, environment, scope: scope?.id });
      return { ok: !result.saturated.length, rps: args.rps, environment: environment ?? null, system: scope?.id ?? null, ...result };
    }),
  );

  server.registerTool(
    'export',
    {
      title: 'Exportar',
      description: 'Exporta a Mermaid (flowchart), C4-PlantUML, Structurizr DSL o JSON. Sin `view` exporta todos los lienzos.',
      inputSchema: z.object({ format: z.enum(EXPORT_FORMATS), view: z.string().optional().describe('Solo este lienzo') }),
      annotations: READ,
    },
    async (args: { format: (typeof EXPORT_FORMATS)[number]; view?: string }) => {
      try {
        const text = await session.run((ws) => exportModel(ws.model, args.format, args.view ? { view: ws.view(args.view).id } : {}));
        return { content: [{ type: 'text', text }] };
      } catch (err) {
        return fail(err);
      }
    },
  );

  // ----- Elementos ----------------------------------------------------------------------------

  server.registerTool(
    'add_element',
    {
      title: 'Agregar elemento',
      description:
        'Crea un elemento. Con `view` lo ubica en ese lienzo (en un lugar libre si no indicás x/y) y, en un lienzo L2/L3, hereda el padre (un container nuevo en el lienzo de contenedores de un sistema queda dentro de ese sistema). El ID se genera del nombre si no lo pasás.',
      inputSchema: z.object({
        kind,
        name: z.string().min(1).optional().describe('Obligatorio, salvo en una instancia (toma el nombre de lo que despliega)'),
        id: z.string().optional().describe('ID explícito (slug). Por defecto, el slug del nombre (en una instancia, <of>-<ambiente>)'),
        parent: z.string().optional().describe('Padre: container → system, component → container, store → system o container, bus → system, group → group, node/infra/instance → node'),
        view: z.string().optional().describe('Lienzo donde ubicarlo'),
        x: z.number().optional(),
        y: z.number().optional(),
        description: z.string().optional().describe('Descripción corta (se ve en el nodo)'),
        docs: z.string().optional().describe('Documentación larga en Markdown'),
        technology: z.array(z.string()).optional().describe('system/container/component/node/infra: IDs del catálogo (java, spring-boot, react, openshift, fortigate, route53…)'),
        containerType: z.enum(CONTAINER_TYPES).optional(),
        role: z.string().optional().describe('Solo actor: rol o persona'),
        engine: z.string().optional().describe('Solo store: motor (postgresql, mysql, mongodb, redis, dynamodb, s3…)'),
        broker: z.string().optional().describe('Solo bus: broker (kafka, rabbitmq, sqs, sns, pubsub…)'),
        topics: z.array(z.string()).optional().describe('Solo bus: tópicos o colas'),
        provider: z.string().optional().describe('group: aws, gcp, azure, onprem, network, platform u other · node: aws, azure, gcp, onprem, openshift, kubernetes, vmware…'),
        region: z.string().optional().describe('Solo group y node'),
        nodeType: z.enum(NODE_TYPES).optional().describe('Solo node: qué es (datacenter, cloud, network = VPC/VNet, cluster, namespace, server, vm…)'),
        account: z.string().optional().describe('Solo node: cuenta, suscripción o proyecto'),
        size: z.string().optional().describe('Solo node: tamaño o tipo de instancia (m5.2xlarge)'),
        instances: z.number().int().positive().optional().describe('Solo node: cantidad de nodos iguales'),
        vlan: z.number().int().min(1).max(4094).optional().describe('Solo node (red o subred): ID de la VLAN. El CIDR va en addresses'),
        gateway: z.string().optional().describe('Solo node (red o subred): su puerta de enlace por defecto'),
        zone: z.string().max(60).optional().describe('Solo node y group: zona de confianza ("Restringida", "DMZ"). Se ve en el título del marco'),
        pending: pending.optional(),
        threats: threats.optional(),
        controls: controls.optional(),
        infraType: z.enum(INFRA_TYPES).optional().describe('Solo infra: firewall, load-balancer, dns, gateway (el de red), api-gateway, ingress, egress, nat, vpn, link (enlace dedicado), security-group, waf, cdn, proxy, router, bastion (jump host), pam'),
        of: z.string().optional().describe('Solo instance: el container, store, bus o system que despliega (ID o nombre)'),
        replicas: z.number().int().positive().optional().describe('Solo instance: réplicas'),
        addresses: z.array(z.string()).optional().describe('node/infra/instance: IPs, CIDRs, hostnames o URLs'),
        interfaces: z
          .array(z.object({ name: z.string().optional(), network: z.string().min(1), address: z.string().optional(), gateway: z.string().optional(), pending: z.array(z.string().min(1)).optional() }))
          .optional()
          .describe('node/infra: interfaces de red, una por cada red a la que está conectado además de la que lo contiene. `network`: ID o nombre de un nodo red/subred; `gateway` solo en la interfaz por la que sale (sin él, esa interfaz solo ve su red). Sin `name` sigue la serie eth0, eth1… Si un dato falta (la IP todavía no está asignada), no lo inventes: `pending: ["IP por asignar"]`'),
        resource: z.string().optional().describe('node/infra/instance: ID del recurso en el proveedor (vpc-…, sg-…, i-…, ARN)'),
        environments: z.array(z.string()).optional().describe('Ambientes donde existe (IDs del workspace). Sin el campo: en todos'),
        external: z.boolean().optional().describe('Elemento externo a la organización'),
        status: status.optional(),
        risk: risk.optional(),
        tags: z.array(z.string()).optional(),
        owner: z.string().optional(),
        groups: z.array(z.string()).optional().describe('Grupos (IDs) a los que pertenece'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { kind: Element['kind']; name?: string; x?: number; y?: number } & Record<string, unknown>) => {
      if ((args.x === undefined) !== (args.y === undefined)) throw new WorkspaceError('invalid-position', 'Indicá x e y juntos');
      if (!args.name && args.kind !== 'instance') throw new WorkspaceError('invalid-name', 'Falta el nombre');
      const { x, y, ...rest } = args;
      const plan = planAddElement(ws.model, { ...(rest as Parameters<typeof planAddElement>[1]), at: x !== undefined && y !== undefined ? { x, y } : undefined });
      const where = plan.view ? `, ubicado en ${plan.view} (${plan.position!.x}, ${plan.position!.y})` : '';
      const result = await apply(ws, plan.op, `${KIND_LABEL[plan.element.kind]} "${plan.element.name}" agregado (${plan.id})${where}`, { id: plan.id, warnings: plan.warnings });
      return { ...result, element: ws.model.elements[plan.id] };
    }),
  );

  server.registerTool(
    'update_element',
    {
      title: 'Modificar elemento',
      description:
        'Cambia campos de un elemento. `patch` reemplaza cada campo indicado; null lo borra. Ej: {"name": "Pagos API v2", "risk": "high", "description": null}. El ID y el tipo no se pueden cambiar (para renombrar cambiá name).',
      inputSchema: z.object({ id: ref('elemento'), patch: patch.describe('Campos a cambiar (null = borrar)') }),
      annotations: WRITE,
    },
    write(async (ws, args: { id: string; patch: Record<string, unknown> }) => {
      const el = ws.element(args.id);
      const warnings: string[] = [];
      const p = { ...args.patch } as ElementPatch;
      if (Array.isArray(p.technology)) p.technology = normalizeTechnologies(p.technology as string[], warnings);
      const result = await apply(ws, { type: 'element.update', id: el.id, patch: p }, `"${el.name}" actualizado (${Object.keys(p).join(', ')})`, { id: el.id, warnings });
      return { ...result, element: ws.model.elements[el.id] };
    }),
  );

  server.registerTool(
    'remove_element',
    {
      title: 'Eliminar elemento',
      description: 'Elimina un elemento del modelo en cascada: sus hijos, sus relaciones, sus lienzos de detalle y su ubicación en todos los lienzos.',
      inputSchema: z.object({ id: ref('elemento') }),
      annotations: DESTRUCTIVE,
    },
    write(async (ws, args: { id: string }) => {
      const el = ws.element(args.id);
      const before = ws.model;
      const result = await apply(ws, { type: 'element.remove', id: el.id }, `"${el.name}" eliminado`);
      const removed = diffModels(before, ws.model)
        .filter((c) => c.kind === 'removed')
        .map((c) => ({ entity: c.entity, id: c.id, name: c.name }));
      return { ...result, removed };
    }),
  );

  // ----- Relaciones ---------------------------------------------------------------------------

  server.registerTool(
    'connect',
    {
      title: 'Conectar elementos',
      description:
        'Crea la relación from → to. En C4 hay una sola relación por par: si ya existe al revés se vuelve bidireccional; si ya existe, se completa con lo indicado. Conectá los elementos más específicos (container → container): Aegon dibuja solo las relaciones implícitas entre sistemas.',
      inputSchema: z.object({
        from: ref('elemento origen'),
        to: ref('elemento destino'),
        label: z.string().optional().describe('Qué hace: "Lee y escribe", "Publica pagos"'),
        description: z.string().optional(),
        protocols: z
          .array(protocolEntry)
          .optional()
          .describe('IDs del catálogo: https, rest, grpc, graphql, kafka, amqp, jdbc, sql, tds, resp, s3-api, sftp, oidc, tcp, bgp… Para decir por qué puerto va cada uno: "dns:53", "ldap:389/636" o { id: "dns", ports: [53] }. Si un protocolo no sigue la política de la relación: "ssh:22=denied" o { id: "syslog", ports: [514], policy: "disabled" }'),
        ports: z.array(z.number().int().min(1).max(65535)).optional().describe('Puertos de destino sin protocolo asignado: [8080]. Con protocolos, mejor el puerto junto a cada uno'),
        bidirectional: z.boolean().optional(),
        back: z
          .object({
            label: z.string().optional().describe('Qué hace en el otro sentido'),
            protocols: z
              .array(protocolEntry)
              .optional()
              .describe('Protocolos del otro sentido, con los puertos por los que escucha "from": "smb:445"'),
          })
          .optional()
          .describe('Lo que va en el otro sentido (de "to" hacia "from"). Declararlo vuelve bidireccional la relación; el lienzo dibuja cada sentido con sus protocolos'),
        policy: policy.optional(),
        when: z.string().optional().describe('Condición o motivo de la política: "Solo en la ventana de mantenimiento"'),
        pending: pending.optional(),
        refs: refs.optional(),
        threats: threats.optional(),
        controls: controls.optional(),
        status: status.optional(),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { from: string; to: string; label?: string; description?: string; protocols?: Relation['protocols']; ports?: number[]; bidirectional?: boolean; back?: { label?: string; protocols?: Relation['protocols'] }; policy?: Relation['policy']; when?: string; pending?: string[]; refs?: string[]; threats?: Relation['threats']; controls?: Relation['controls']; status?: Relation['status'] }) => {
      const plan = planConnect(ws.model, { ...args, direction: args.bidirectional ? 'bidirectional' : undefined });
      const names = `${ws.model.elements[plan.from]!.name} → ${ws.model.elements[plan.to]!.name}`;
      const text = { created: 'Relación creada', bidirectional: 'Relación ahora bidireccional', updated: 'Relación actualizada', exists: 'Ya estaban conectados, sin cambios' }[plan.result];
      const extra = { result: plan.result, id: plan.id, warnings: plan.warnings, suggestedProtocols: plan.suggestions };
      const result = plan.op ? await apply(ws, plan.op, `${text}: ${names} (${plan.id})`, extra) : { ok: true, summary: `${text}: ${names} (${plan.id})`, ...extra, written: [], deleted: [] };
      return { ...result, relation: ws.model.relations[plan.id] };
    }),
  );

  server.registerTool(
    'update_relation',
    {
      title: 'Modificar relación',
      description: 'Cambia campos de una relación (refs, label, description, protocols, ports, direction, back, policy, when, pending, status, tags, from, to). null borra el campo. `policy` es allowed, optional, disabled, conditional o denied (un protocolo puede llevar la suya: { id, ports, policy }). `back` es lo que va en el otro sentido de una bidireccional: { label, protocols } y se reemplaza entero.',
      inputSchema: z.object({ id: z.string().min(1), patch: patch.describe('Campos a cambiar (null = borrar)') }),
      annotations: WRITE,
    },
    write(async (ws, args: { id: string; patch: Record<string, unknown> }) => {
      const warnings: string[] = [];
      const p = { ...args.patch } as RelationPatch;
      if (Array.isArray(p.protocols)) p.protocols = normalizeProtocols(p.protocols, warnings);
      if (p.back && Array.isArray(p.back.protocols)) p.back = { ...p.back, protocols: normalizeProtocols(p.back.protocols, warnings) };
      const result = await apply(ws, { type: 'relation.update', id: args.id, patch: p }, `Relación ${args.id} actualizada`, { id: args.id, warnings });
      return { ...result, relation: ws.model.relations[args.id] };
    }),
  );

  server.registerTool(
    'remove_relation',
    {
      title: 'Eliminar relación',
      description: 'Elimina una relación (y su estilo en los lienzos).',
      inputSchema: z.object({ id: z.string().min(1) }),
      annotations: DESTRUCTIVE,
    },
    write((ws, args: { id: string }) => apply(ws, { type: 'relation.remove', id: args.id }, `Relación ${args.id} eliminada`)),
  );

  // ----- Lienzos ------------------------------------------------------------------------------

  server.registerTool(
    'create_view',
    {
      title: 'Crear lienzo (contexto o despliegue)',
      description:
        'Crea un lienzo vacío: de contexto (nivel 1, por defecto) o de despliegue de un ambiente (`level: deployment` + `environment`, opcionalmente del sistema `scope`). Para L2/L3 usá create_child_view.',
      inputSchema: z.object({
        name: z.string().min(1).optional().describe('Por defecto, en despliegue: "<sistema> · Despliegue <ambiente>"'),
        level: z.enum(['1', 'deployment']).optional().describe('1 (contexto) o deployment'),
        environment: z.string().optional().describe('Solo despliegue: ID del ambiente (definilo antes con update_workspace)'),
        scope: z.string().optional().describe('Solo despliegue: sistema cuyo despliegue se muestra'),
        description: z.string().optional(),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { name?: string; level?: '1' | 'deployment'; environment?: string; scope?: string; description?: string }) => {
      const deployment = args.level === 'deployment';
      if (deployment && !args.environment) throw new WorkspaceError('invalid-field', 'Un lienzo de despliegue necesita `environment`');
      if (deployment && !(ws.model.workspace.environments ?? []).some((e) => e.id === args.environment)) {
        throw new WorkspaceError('invalid-field', `El ambiente "${args.environment}" no está definido: agregalo con update_workspace (environments)`);
      }
      if (!deployment && (args.environment || args.scope)) throw new WorkspaceError('invalid-field', '`environment` y `scope` solo aplican a un lienzo de despliegue');
      const scope = args.scope ? ws.element(args.scope) : undefined;
      if (scope && scope.kind !== 'system') throw new WorkspaceError('invalid-scope', `Un lienzo de despliegue muestra un sistema; "${scope.name}" es un ${scope.kind}`);
      const name = args.name ?? (deployment ? deploymentViewName(ws.model, args.environment!, scope?.id) : undefined);
      if (!name) throw new WorkspaceError('invalid-name', 'Falta el nombre del lienzo');
      const { op, id } = createViewOp(ws.model, name, deployment ? 'deployment' : 1, scope?.id, args.environment);
      args = { ...args, name };
      const final: Op = args.description && op.type === 'view.add' ? { ...op, view: { ...op.view, description: args.description } } : op;
      return apply(ws, final, `Lienzo "${name}" creado (${id})`, { id });
    }),
  );

  server.registerTool(
    'create_child_view',
    {
      title: 'Abrir lienzo de detalle',
      description:
        'Lienzo L2 (contenedores) de un sistema o L3 (componentes) de un contenedor. Si no existe, lo crea con sus hijos y los elementos externos con los que se relacionan, ya ubicados.',
      inputSchema: z.object({ element: ref('sistema o contenedor') }),
      annotations: WRITE,
    },
    write(async (ws, args: { element: string }) => {
      const el = ws.element(args.element);
      const result = ensureChildViewOp(ws.model, el.id);
      if (!result) throw new WorkspaceError('invalid-scope', `Solo un sistema (L2) o un contenedor (L3) tienen lienzo de detalle; "${el.name}" es un ${el.kind}`);
      if (!result.op) return { ok: true, created: false, id: result.viewId, summary: `"${el.name}" ya tiene su lienzo ${result.viewId}`, written: [], deleted: [] };
      const out = await apply(ws, result.op, `Lienzo ${result.viewId} creado`, { created: true, id: result.viewId });
      return { ...out, nodes: Object.keys(ws.model.views[result.viewId]!.nodes) };
    }),
  );

  server.registerTool(
    'update_view',
    {
      title: 'Modificar lienzo',
      description: 'Cambia el nombre, la descripción o (en despliegue) el ambiente de un lienzo.',
      inputSchema: z.object({
        id: ref('lienzo'),
        name: z.string().min(1).optional(),
        description: z.string().nullable().optional(),
        environment: z.string().optional().describe('Solo despliegue: ID del ambiente'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { id: string; name?: string; description?: string | null; environment?: string }) => {
      const view = ws.view(args.id);
      const p: Record<string, unknown> = {};
      if (args.name !== undefined) p.name = args.name;
      if (args.description !== undefined) p.description = args.description;
      if (args.environment !== undefined) p.environment = args.environment;
      return apply(ws, { type: 'view.update', id: view.id, patch: p }, `Lienzo ${view.id} actualizado`, { id: view.id });
    }),
  );

  server.registerTool(
    'remove_view',
    {
      title: 'Eliminar lienzo',
      description: 'Elimina un lienzo. Los elementos siguen en el modelo.',
      inputSchema: z.object({ id: ref('lienzo') }),
      annotations: DESTRUCTIVE,
    },
    write(async (ws, args: { id: string }) => {
      const view = ws.view(args.id);
      return apply(ws, { type: 'view.remove', id: view.id }, `Lienzo ${view.id} eliminado`);
    }),
  );

  server.registerTool(
    'place',
    {
      title: 'Ubicar en un lienzo',
      description:
        'Ubica elementos existentes en un lienzo (el mismo elemento del modelo, no una copia). Con `positions` los mueve a esas coordenadas; sin posición, los nuevos van a un lugar libre y los ya ubicados no se mueven.',
      inputSchema: z.object({
        view: ref('lienzo'),
        elements: z.array(z.string()).optional().describe('IDs a ubicar'),
        positions: z.record(z.string(), position).optional().describe('Posición explícita por ID: {"api": {"x": 0, "y": 200}}'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { view: string; elements?: string[]; positions?: Record<string, { x: number; y: number; w?: number; h?: number }> }) => {
      const plan = planPlace(ws.model, args.view, args.elements ?? [], args.positions ?? {});
      if (!plan.op) return { ok: true, summary: 'Nada que ubicar', view: plan.view, skipped: plan.skipped, written: [], deleted: [] };
      return apply(ws, plan.op, `${Object.keys(plan.nodes).length} elemento(s) ubicados en ${plan.view}`, { view: plan.view, nodes: plan.nodes, skipped: plan.skipped });
    }),
  );

  server.registerTool(
    'set_note',
    {
      title: 'Nota de un lienzo',
      description:
        'Pone, cambia o quita una nota de un lienzo: un texto siempre a la vista en el diagrama, que también sale en la exportación (PNG/PDF). Sirve para lo que el diagrama tiene que decir y no es un elemento ni una relación ("Sin ruteo entre redes", "Pendiente de definir con Redes"). Con `on`, queda anclada a ese elemento y se mueve con él. Sin `id` crea una nota; con `id` cambia esa (solo los campos indicados) o, con `remove`, la quita.',
      inputSchema: z.object({
        view: ref('lienzo'),
        id: z.string().optional().describe('Nota existente (clave en `notes` del lienzo). Sin valor, crea una'),
        text: z.string().optional().describe('Texto. Admite **negrita**, `código`, listas con "-" y saltos de línea'),
        on: z.string().optional().describe('ID o nombre del elemento del que habla (tiene que estar en el lienzo)'),
        at: z.object({ x: z.number(), y: z.number() }).optional().describe('Posición absoluta en el lienzo. Sin valor, un lugar libre'),
        tone: z.enum(NOTE_TONES).optional().describe('neutral (gris, por defecto), accent (azul), ok (verde), warn (ámbar), danger (rojo), violet'),
        width: z.number().positive().optional().describe('Ancho en px (220 por defecto)'),
        remove: z.boolean().optional(),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { view: string; id?: string; text?: string; on?: string; at?: { x: number; y: number }; tone?: string; width?: number; remove?: boolean }) => {
      const plan = planNote(ws.model, args);
      const extra = { result: plan.result, view: plan.view, id: plan.id, note: plan.note };
      if (!plan.op) return { ok: true, summary: `La nota ${plan.id} ya estaba así`, ...extra, written: [], deleted: [] };
      const what = plan.result === 'removed' ? 'quitada de' : plan.result === 'created' ? 'agregada a' : 'actualizada en';
      return apply(ws, plan.op, `Nota ${plan.id} ${what} ${plan.view}`, extra);
    }),
  );

  const securityShape = {
    target: z.string().min(1).describe('Dónde: un elemento (ID o nombre) o una relación (su ID, "origen--destino")'),
    title: z.string().optional().describe('Qué es, en una frase. Obligatorio al crear'),
    remove: z.boolean().optional(),
  };
  const securityResult = async (ws: Workspace, plan: ReturnType<typeof planThreat> | ReturnType<typeof planControl>, noun: string, key: 'threat' | 'control') => {
    const extra = { result: plan.result, target: plan.target, id: plan.id, [key]: plan.value, warnings: plan.warnings };
    const text = { created: 'en', updated: 'actualizado en', removed: 'quitado de', unchanged: 'sin cambios en' }[plan.result];
    const summary = `${noun} ${plan.id} ${text} ${plan.name} (${plan.target.id})`;
    return plan.op ? apply(ws, plan.op, summary, extra) : { ok: true, summary, ...extra, written: [], deleted: [] };
  };

  server.registerTool(
    'set_threat',
    {
      title: 'Registrar amenaza',
      description:
        'Registra, cambia o quita una amenaza del modelado de amenazas sobre un elemento o una relación (trazabilidad: Aegon no hace el modelado, guarda dónde cae cada amenaza y qué la mitiga). Si `id` ya existe ahí, cambia solo los campos indicados. `controls` son IDs de controles declarados con `set_control` donde se aplican. El lienzo muestra un escudo con la cantidad, en rojo si alguna alta o crítica no tiene control, y `validate` avisa.',
      inputSchema: z.object({
        ...securityShape,
        id: z.string().min(1).max(40).describe('ID de la amenaza en el modelado de amenazas: "T-07"'),
        severity: z.enum(RISKS).optional(),
        controls: z.array(z.string().min(1)).optional().describe('IDs de los controles que la mitigan (reemplaza la lista): ["C-02"]'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { target: string; id: string; title?: string; severity?: string; controls?: string[]; remove?: boolean }) => securityResult(ws, planThreat(ws.model, args), 'Amenaza', 'threat')),
  );

  server.registerTool(
    'set_control',
    {
      title: 'Declarar control',
      description:
        'Declara, cambia o quita un control de seguridad en el elemento o la relación donde se aplica (el firewall, la regla, el equipo). Las amenazas lo apuntan por ID desde cualquier parte del modelo (`set_threat` con `controls`). El mismo control puede declararse en varios lugares.',
      inputSchema: z.object({ ...securityShape, id: z.string().min(1).max(40).describe('ID del control: "C-02"') }),
      annotations: WRITE,
    },
    write(async (ws, args: { target: string; id: string; title?: string; remove?: boolean }) => securityResult(ws, planControl(ws.model, args), 'Control', 'control')),
  );

  server.registerTool(
    'unplace',
    {
      title: 'Quitar de un lienzo',
      description: 'Quita elementos de un lienzo sin borrarlos del modelo.',
      inputSchema: z.object({ view: ref('lienzo'), elements: z.array(z.string()).min(1) }),
      annotations: WRITE,
    },
    write(async (ws, args: { view: string; elements: string[] }) => {
      const view = ws.view(args.view);
      const ids = args.elements.map((r) => ws.element(r).id);
      return apply(ws, { type: 'view.unplace', view: view.id, ids }, `${ids.length} elemento(s) quitados de ${view.id}`, { view: view.id, ids });
    }),
  );

  server.registerTool(
    'layout_view',
    {
      title: 'Ordenar lienzo',
      description:
        'Ordena automáticamente un lienzo (por capas siguiendo las relaciones, como Shift+L en la app; los nodos de despliegue y grupos envuelven a lo que contienen). Con `elements` ordena solo esos. Con `fitFrames` no mueve nada: solo ajusta cada marco (nodo o grupo) a su contenido.',
      inputSchema: z.object({
        view: ref('lienzo'),
        elements: z.array(z.string()).optional(),
        fitFrames: z.boolean().optional().describe('Solo ajustar los marcos a su contenido'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { view: string; elements?: string[]; fitFrames?: boolean }) => {
      if (args.fitFrames) {
        const view = ws.view(args.view);
        const op = fitFramesOp(ws.model, view.id);
        if (!op) return { ok: true, summary: `Los marcos de ${view.id} ya envuelven a su contenido`, written: [], deleted: [] };
        return apply(ws, op, `Marcos de ${view.id} ajustados a su contenido`, { view: view.id });
      }
      const plan = await planLayout(ws.model, args.view, args.elements);
      if (!plan.op) return { ok: true, summary: `El lienzo ${plan.view} ya está ordenado`, moved: 0, written: [], deleted: [] };
      return apply(ws, plan.op, `Lienzo ${plan.view} ordenado (${plan.moved} nodos movidos)`, { view: plan.view, moved: plan.moved });
    }),
  );

  server.registerTool(
    'set_edge_style',
    {
      title: 'Estilo de una relación en un lienzo',
      description: 'Forma de la línea (curved, straight, step) u ocultarla en un lienzo puntual. Sin shape ni hidden vuelve al estilo por defecto.',
      inputSchema: z.object({ view: ref('lienzo'), relation: z.string().min(1), shape: z.enum(['curved', 'straight', 'step']).optional(), hidden: z.boolean().optional() }),
      annotations: WRITE,
    },
    write(async (ws, args: { view: string; relation: string; shape?: 'curved' | 'straight' | 'step'; hidden?: boolean }) => {
      const view = ws.view(args.view);
      if (!ws.model.relations[args.relation]) throw new WorkspaceError('not-found', `No existe la relación "${args.relation}"`);
      const style: { shape?: 'curved' | 'straight' | 'step'; hidden?: boolean } = {};
      if (args.shape && args.shape !== 'curved') style.shape = args.shape;
      if (args.hidden) style.hidden = true;
      return apply(ws, { type: 'view.edge', view: view.id, relation: args.relation, style: Object.keys(style).length ? style : null }, `Estilo de ${args.relation} en ${view.id} actualizado`);
    }),
  );

  // ----- Flujos -------------------------------------------------------------------------------

  server.registerTool(
    'list_flows',
    {
      title: 'Listar flujos',
      description:
        'Flujos: recorridos paso a paso por la arquitectura (quién le habla a quién y en qué orden) que la app reproduce como presentación. Filtro opcional: los que involucran a un elemento.',
      inputSchema: z.object({ element: z.string().optional().describe('Solo los flujos con algún paso sobre este elemento') }),
      annotations: READ,
    },
    read((ws, args: { element?: string }) => {
      let items = sortedValues(ws.model.flows ?? {}).map(flowBrief);
      if (args.element) {
        const id = ws.element(args.element).id;
        items = items.filter((f) => f.elements.includes(id));
      }
      return { total: items.length, flows: items };
    }),
  );

  server.registerTool(
    'get_flow',
    {
      title: 'Ver flujo',
      description:
        'Un flujo completo: `flow` tal como está en el YAML (para editarlo con update_flow), `steps` numerados como en la app (1, 2, 5A.1…) con su título visible y la relación que dibuja cada mensaje, `text` legible y los avisos de validación.',
      inputSchema: z.object({ id: ref('flujo') }),
      annotations: READ,
    },
    read((ws, args: { id: string }) => {
      const flow = findFlow(ws.model, args.id);
      return { ...flowDetail(ws.model, flow), text: flowToText(ws.model, flow), file: ws.fileOf('flow', flow.id) ?? null };
    }),
  );

  server.registerTool(
    'create_flow',
    {
      title: 'Crear flujo',
      description:
        'Crea un flujo, vacío o con sus pasos. Los mensajes usan la relación entre sus extremos (conectalos antes con connect; si no hay relación se avisa y la app dibuja una flecha temporal). `view` es el lienzo donde arranca la presentación (los pasos con elementos de otro nivel abren el lienzo que los muestra).',
      inputSchema: z.object({
        name: z.string().min(1),
        id: z.string().optional().describe('ID explícito (slug). Por defecto, el slug del nombre'),
        description: z.string().optional(),
        view: z.string().optional().describe('Lienzo donde se reproduce (ID o nombre)'),
        steps: z.array(step).optional().describe('Pasos en orden (mismo formato que add_flow_step)'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { name: string; id?: string; description?: string; view?: string; steps?: StepInput[] }) => {
      const plan = planCreateFlow(ws.model, args);
      const result = await apply(ws, plan.op, `Flujo "${args.name}" creado (${plan.id})`, { id: plan.id, warnings: plan.warnings });
      return { ...result, steps: numberedSteps(ws.model, ws.model.flows![plan.id]!) };
    }),
  );

  server.registerTool(
    'add_flow_step',
    {
      title: 'Agregar paso a un flujo',
      description:
        'Agrega un paso al final del flujo (o en `position`). Con `path` ("5A" = camino A del paso 5) lo agrega dentro de ese camino de una bifurcación. Para bifurcar, agregá un paso paths con los nombres de los caminos y después sus pasos con `path`. Devuelve el número del paso nuevo (`step`) y cómo quedó (`added`); get_flow trae el flujo entero.',
      inputSchema: z.object({
        id: ref('flujo'),
        ...stepShape,
        path: z.string().optional().describe('Camino donde agregarlo: número del paso paths + letra ("5A")'),
        position: z.number().int().positive().optional().describe('Posición (desde 1) en el flujo o en el camino. Por defecto, al final'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: StepInput & { id: string; path?: string; position?: number }) => {
      const { id, path, position, ...input } = args;
      const plan = planAddFlowStep(ws.model, id, input, { path, position });
      const result = await apply(ws, plan.op, `Paso ${plan.label} agregado a "${plan.flow.name}"`, { id: plan.flow.id, step: plan.label, warnings: plan.warnings });
      const flow = ws.model.flows![plan.flow.id]!;
      return { ...result, added: numberedStepAt(ws.model, flow, plan.label), totalSteps: flow.steps.length };
    }),
  );

  server.registerTool(
    'update_flow',
    {
      title: 'Modificar flujo',
      description:
        'Cambia nombre, descripción o lienzo de un flujo (null borra description/view). `steps` reemplaza la lista completa de pasos: así se reordenan, editan o quitan (partí de `flow.steps` de get_flow).',
      inputSchema: z.object({
        id: ref('flujo'),
        name: z.string().min(1).optional(),
        description: z.string().nullable().optional(),
        view: z.string().nullable().optional().describe('Lienzo donde se reproduce (ID o nombre)'),
        steps: z.array(step).optional().describe('Lista completa de pasos (reemplaza la actual)'),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { id: string; name?: string; description?: string | null; view?: string | null; steps?: StepInput[] }) => {
      const { id, ...input } = args;
      const plan = planUpdateFlow(ws.model, id, input);
      if (!plan.fields.length) throw new WorkspaceError('empty-patch', 'Indicá qué cambiar: name, description, view o steps');
      const result = await apply(ws, plan.op, `Flujo "${plan.flow.name}" actualizado (${plan.fields.join(', ')})`, { id: plan.flow.id, warnings: plan.warnings });
      return { ...result, steps: numberedSteps(ws.model, ws.model.flows![plan.flow.id]!) };
    }),
  );

  server.registerTool(
    'delete_flow',
    {
      title: 'Eliminar flujo',
      description: 'Elimina un flujo. Avisa si otros flujos continuaban en él (sus pasos goto quedan rotos).',
      inputSchema: z.object({ id: ref('flujo') }),
      annotations: DESTRUCTIVE,
    },
    write(async (ws, args: { id: string }) => {
      const plan = planDeleteFlow(ws.model, args.id);
      return apply(ws, plan.op, `Flujo "${plan.flow.name}" eliminado`, { id: plan.flow.id, warnings: plan.warnings });
    }),
  );

  // ----- Comentarios --------------------------------------------------------------------------

  server.registerTool(
    'list_comments',
    {
      title: 'Listar comentarios',
      description: 'Comentarios sobre los lienzos (notas, preguntas, advertencias) con sus respuestas, en orden cronológico. Filtros por lienzo, elemento anclado y estado.',
      inputSchema: z.object({
        view: z.string().optional().describe('Solo los de este lienzo (ID o nombre)'),
        element: z.string().optional().describe('Solo los anclados a este elemento'),
        status: commentStatus.optional().describe('open (sin resolver), resolved o all (por defecto)'),
      }),
      annotations: READ,
    },
    read((ws, args: { view?: string; element?: string; status?: CommentStatus }) => {
      const items = listComments(ws.model, args);
      return {
        total: items.length,
        open: items.filter((c) => !c.resolved).length,
        resolved: items.filter((c) => c.resolved).length,
        comments: items.map((c) => commentBrief(ws.model, c)),
      };
    }),
  );

  server.registerTool(
    'add_comment',
    {
      title: 'Comentar',
      description:
        'Deja un comentario en un lienzo. Con `element` queda anclado a ese elemento (se mueve con él) y, sin `view`, va al lienzo donde el elemento está con sus hermanos. Sin x/y se ubica solo (junto al elemento o a la derecha del contenido).',
      inputSchema: z.object({
        body: z.string().min(1).describe('Texto del comentario'),
        view: z.string().optional().describe('Lienzo (ID o nombre)'),
        element: z.string().optional().describe('Elemento al que se ancla (tiene que estar ubicado en el lienzo)'),
        title: z.string().optional(),
        icon: z.enum(COMMENT_ICONS).optional().describe('Por defecto message'),
        color: z.enum(COMMENT_COLORS).optional().describe('Por defecto accent'),
        x: z.number().optional().describe('Posición; anclado, relativa a la esquina del elemento'),
        y: z.number().optional(),
        author: z.string().min(1).optional().describe(`Firma. Por defecto "${DEFAULT_AUTHOR}"`),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { body: string; view?: string; element?: string; title?: string; icon?: CommentIcon; color?: CommentColor; x?: number; y?: number; author?: string }) => {
      const { comment, op } = planAddComment(ws.model, { ...args, author: args.author ?? DEFAULT_AUTHOR });
      const where = comment.element ? `${comment.view}, anclado a ${comment.element}` : comment.view;
      const result = await apply(ws, op, `Comentario agregado en ${where} (${comment.id})`, { id: comment.id });
      return { ...result, comment: commentBrief(ws.model, ws.model.comments![comment.id]!) };
    }),
  );

  server.registerTool(
    'reply_comment',
    {
      title: 'Responder comentario',
      description: 'Agrega una respuesta al hilo de un comentario.',
      inputSchema: z.object({
        id: z.string().min(1).describe('ID del comentario'),
        body: z.string().min(1),
        author: z.string().min(1).optional().describe(`Firma. Por defecto "${DEFAULT_AUTHOR}"`),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: { id: string; body: string; author?: string }) => {
      const { op, comment } = planReplyComment(ws.model, args.id, { body: args.body, author: args.author ?? DEFAULT_AUTHOR });
      const result = await apply(ws, op, `Respuesta agregada al comentario ${comment.id}`, { id: comment.id });
      return { ...result, comment: commentBrief(ws.model, ws.model.comments![comment.id]!) };
    }),
  );

  server.registerTool(
    'resolve_comment',
    {
      title: 'Resolver comentario',
      description: 'Marca un comentario como resuelto (la app lo muestra atenuado, con un tilde) o, con resolved=false, lo reabre.',
      inputSchema: z.object({ id: z.string().min(1).describe('ID del comentario'), resolved: z.boolean().optional().describe('false lo reabre. Por defecto true') }),
      annotations: WRITE,
    },
    write(async (ws, args: { id: string; resolved?: boolean }) => {
      const resolved = args.resolved ?? true;
      const { op, comment } = planResolveComment(ws.model, args.id, resolved);
      const verb = resolved ? 'resuelto' : 'reabierto';
      if (!op) return { ok: true, summary: `El comentario ${comment.id} ya estaba ${resolved ? 'resuelto' : 'abierto'}`, id: comment.id, written: [], deleted: [] };
      return apply(ws, op, `Comentario ${comment.id} ${verb}`, { id: comment.id });
    }),
  );

  server.registerTool(
    'delete_comment',
    {
      title: 'Eliminar comentario',
      description: 'Elimina un comentario con sus respuestas. Para cerrarlo sin perder el hilo, usá resolve_comment.',
      inputSchema: z.object({ id: z.string().min(1).describe('ID del comentario') }),
      annotations: DESTRUCTIVE,
    },
    write(async (ws, args: { id: string }) => {
      const comment = findComment(ws.model, args.id);
      return apply(ws, { type: 'comment.remove', id: comment.id }, `Comentario ${comment.id} eliminado`, { id: comment.id });
    }),
  );

  // ----- Workspace ----------------------------------------------------------------------------

  server.registerTool(
    'update_workspace',
    {
      title: 'Modificar workspace',
      description:
        'Cambia los datos del workspace (y del documento que se exporta: código, versión, fecha, arquitecto, organización), los ambientes o el lienzo por defecto. null borra el campo.',
      inputSchema: z.object({
        name: z.string().min(1).optional(),
        description: z.string().nullable().optional(),
        organization: z.string().nullable().optional().describe('Unidad u organización responsable'),
        architect: z.string().nullable().optional().describe('Autor o arquitecto'),
        code: z.string().nullable().optional().describe('Código del documento o del cambio (ARQ-1024, un ticket)'),
        version: z.string().nullable().optional().describe('Versión del documento (v1.9)'),
        date: z.string().nullable().optional().describe('Fecha de la versión (AAAA-MM-DD)'),
        environments: z
          .array(z.object({ id: z.string().min(1), name: z.string().min(1) }))
          .nullable()
          .optional()
          .describe('Ambientes en orden: [{"id": "qa", "name": "QA"}, {"id": "prod", "name": "Producción"}]. Reemplaza la lista'),
        defaultView: z.string().nullable().optional(),
      }),
      annotations: WRITE,
    },
    write(async (ws, args: Record<string, unknown>) => {
      if (typeof args.date === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new WorkspaceError('invalid-field', 'La fecha va como AAAA-MM-DD');
      const p: WorkspacePatch = {};
      for (const [key, value] of Object.entries(args)) if (value !== undefined) (p as Record<string, unknown>)[key] = value;
      if (typeof p.defaultView === 'string') p.defaultView = ws.view(p.defaultView).id;
      return apply(ws, { type: 'workspace.update', patch: p }, 'Workspace actualizado');
    }),
  );
}

