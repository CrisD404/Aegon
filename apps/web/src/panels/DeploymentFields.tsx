import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ChevronDown, Clock, Trash2 } from 'lucide-react';
import {
  INFRA_TYPES,
  INFRA_TYPE_LABEL,
  INSTANCE_OF_KINDS,
  NODE_PROVIDER_CATALOG,
  NODE_TYPES,
  NODE_TYPE_LABEL,
  canHaveParent,
  deploymentPath,
  networkCandidates,
  networkGateway,
  nextInterfaceName,
  parseCidr,
  pendingText,
  sortedValues,
  type Element,
  type ElementPatch,
  type NetworkInterface,
  type NodeDetails,
} from '@aegon/core';
import { useWorkspace } from '../store/workspace.ts';
import { revealElement } from '../lib/actions.ts';
import { Field, Select, TagInput, TextInput, cn, summarize } from '../ui/primitives.tsx';

type Update = (patch: ElementPatch, field: string) => void;
type DeploymentElement = Extract<Element, { kind: 'node' | 'infra' | 'instance' }>;
type NodeElement = Extract<Element, { kind: 'node' }>;

/**
 * Lo esencial de un elemento de despliegue, siempre a la vista en el inspector: qué es el nodo o
 * la infraestructura, qué despliega una instancia y dónde está (nodo padre). El resto va en
 * secciones plegables: `NodeDetailFields` (tamaño, región…) y `NetworkFields` (direcciones).
 */
export function DeploymentFields({ el, update }: { el: DeploymentElement; update: Update }) {
  const model = useWorkspace((s) => s.model);
  const hosts = sortedValues(model.elements).filter((n) => n.kind === 'node' && n.id !== el.id && canHaveParent(el.kind, n.kind));
  // El camino completo solo suma si hay más de un nivel: con uno, es lo que ya dice el selector.
  const path = deploymentPath(model, el.id);
  const parent = el.parent ? model.elements[el.parent] : undefined;
  const showPath = Boolean(path) && path !== parent?.name;

  return (
    <>
      {el.kind === 'node' ? <NodeFields el={el} update={update} /> : null}
      {el.kind === 'infra' ? (
        <Field label="Tipo de infraestructura">
          <Select value={el.infra.type} onChange={(v) => v && update({ infra: { type: v } }, 'infra')} options={INFRA_TYPES.map((t) => ({ value: t, label: INFRA_TYPE_LABEL[t] }))} />
        </Field>
      ) : null}
      {el.kind === 'instance' ? <InstanceFields el={el} update={update} /> : null}

      <Field label="Dentro de">
        <Select
          value={el.parent}
          onChange={(v) => update({ parent: v ?? null }, 'parent')}
          options={hosts.map((n) => ({ value: n.id, label: n.name }))}
          placeholder={el.kind === 'node' ? 'Nada (nodo raíz)' : 'Ningún nodo'}
        />
        {showPath ? <span className="mt-1 block truncate text-[11px] text-fg-subtle" title={path}>{path}</span> : null}
      </Field>
    </>
  );
}

function setNodeDetails(el: NodeElement, update: Update, patch: Partial<NodeDetails>) {
  const next: Record<string, unknown> = { ...el.node, ...patch };
  for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === '' || Number.isNaN(next[k])) delete next[k];
  update({ node: next as NodeDetails }, 'node');
}

function NodeFields({ el, update }: { el: NodeElement; update: Update }) {
  const setNode = (patch: Partial<NodeDetails>) => setNodeDetails(el, update, patch);
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Tipo de nodo">
        <Select value={el.node.type} onChange={(v) => v && setNode({ type: v })} options={NODE_TYPES.map((t) => ({ value: t, label: NODE_TYPE_LABEL[t] }))} />
      </Field>
      <Field label="Proveedor">
        <Select value={el.node.provider} onChange={(v) => setNode({ provider: v })} options={NODE_PROVIDER_CATALOG.map((p) => ({ value: p.id, label: p.name }))} placeholder="Sin especificar" />
      </Field>
    </div>
  );
}

/** Datos secundarios de un nodo (sección "Detalles"): tamaño, cantidad, región y cuenta. */
export function NodeDetailFields({ el, update }: { el: NodeElement; update: Update }) {
  const setNode = (patch: Partial<NodeDetails>) => setNodeDetails(el, update, patch);
  return (
    <>
      <div className="grid grid-cols-[1fr_88px] gap-3">
        <Field label="Tamaño / tipo de instancia">
          <TextInput value={el.node.size ?? ''} onChange={(e) => setNode({ size: e.target.value || undefined })} placeholder="m5.2xlarge" className="font-mono text-[12px]" />
        </Field>
        <Field label="Cantidad">
          <TextInput type="number" min={1} value={el.node.instances ?? ''} onChange={(e) => setNode({ instances: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : undefined })} placeholder="1" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Región / sitio">
          <TextInput value={el.node.region ?? ''} onChange={(e) => setNode({ region: e.target.value || undefined })} placeholder="us-east-1" />
        </Field>
        <Field label="Cuenta / proyecto">
          <TextInput value={el.node.account ?? ''} onChange={(e) => setNode({ account: e.target.value || undefined })} placeholder="qa-123" />
        </Field>
      </div>
    </>
  );
}

/** Resumen de `NodeDetailFields`: `m5.2xlarge × 3 · us-east-1 · prod-123`. */
export function nodeDetailsSummary(el: NodeElement): string {
  const { size, instances, region, account } = el.node;
  const count = instances && instances > 1 ? `× ${instances}` : undefined;
  return summarize(size ? [size, count].filter(Boolean).join(' ') : count, region, account);
}

/** Datos de red (sección "Red"): direcciones e ID del recurso en el proveedor. */
export function NetworkFields({ el, update }: { el: DeploymentElement; update: Update }) {
  // VLAN y puerta de enlace son de una red: se ofrecen ahí (o donde ya estén cargadas).
  const isNetwork = el.kind === 'node' && (el.node.type === 'network' || el.node.type === 'subnet' || el.node.vlan !== undefined || el.node.gateway !== undefined);
  return (
    <>
      {el.kind === 'node' && isNetwork ? (
        <div className="grid grid-cols-[88px_1fr] gap-3">
          <Field label="VLAN">
            <DraftInput
              value={el.node.vlan ? String(el.node.vlan) : ''}
              onCommit={(v) => {
                const n = Math.round(Number(v));
                if (!v) setNodeDetails(el, update, { vlan: undefined });
                else if (n >= 1 && n <= 4094) setNodeDetails(el, update, { vlan: n });
              }}
              inputMode="numeric"
              placeholder="ID"
              title="ID de la VLAN (1 a 4094)"
              className="font-mono text-[12px]"
              data-testid="network-vlan"
            />
          </Field>
          <Field label="Puerta de enlace">
            <DraftInput value={el.node.gateway ?? ''} onCommit={(v) => setNodeDetails(el, update, { gateway: v || undefined })} placeholder="10.0.0.1" className="font-mono text-[12px]" data-testid="network-gateway" />
          </Field>
        </div>
      ) : null}
      <Field label="Direcciones" hint="IPs, CIDRs, hosts o URLs">
        <TagInput values={el.addresses ?? []} onChange={(v) => update({ addresses: v.length ? v : null }, 'addresses')} placeholder="10.0.0.12, app.example.com:8443…" renderChip={(v) => <span className="font-mono text-[11px]">{v}</span>} />
      </Field>
      <Field label="ID del recurso" hint="vpc-…, sg-…, i-…, ARN">
        <TextInput value={el.resource ?? ''} onChange={(e) => update({ resource: e.target.value.trim() ? e.target.value : null }, 'resource')} placeholder="Opcional" className="font-mono text-[12px]" />
      </Field>
      {el.kind === 'node' || el.kind === 'infra' ? <InterfacesField el={el} update={update} /> : null}
    </>
  );
}

type Networked = Extract<Element, { kind: 'node' | 'infra' }>;

/** Texto que se sigue escribiendo aunque todavía no sea válido: avisa solo los valores que sirven. */
function DraftInput({ value, onCommit, required, ...rest }: { value: string; onCommit: (v: string) => void; required?: boolean } & Omit<React.ComponentProps<typeof TextInput>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <TextInput
      {...rest}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const next = e.target.value.trim();
        if (next || !required) onCommit(next);
      }}
      onBlur={() => setDraft(value)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/**
 * Interfaces de red del equipo: una fila por red a la que está conectado. Cerrada, cada una es un
 * renglón (`eth0 · VLAN de gestión · 10.50.10.5`); al tocarla se abre para editarla. Conectar a otra
 * red es elegirla: el nombre sigue la serie y la IP se carga después.
 */
function InterfacesField({ el, update }: { el: Networked; update: Update }) {
  const model = useWorkspace((s) => s.model);
  const interfaces = el.interfaces ?? [];
  const [open, setOpen] = useState<number | null>(null);
  const networks = useMemo(() => networkCandidates(model, el.id), [model, el.id]);
  const options = networks.map((n) => {
    const cidr = n.addresses?.find((a) => parseCidr(a));
    return { value: n.id, label: cidr ? `${n.name} · ${cidr}` : n.name };
  });
  const write = (next: NetworkInterface[], step: string) => update({ interfaces: next.length ? next : null }, step);
  const change = (index: number, patch: Partial<Record<'name' | 'network' | 'address' | 'gateway', string>> & { pending?: string }) => {
    const next = interfaces.map((iface, i) => {
      if (i !== index) return iface;
      const { pending, ...fields } = patch;
      const merged: Record<string, unknown> = { ...iface, ...fields };
      for (const key of ['address', 'gateway']) if (!merged[key]) delete merged[key];
      // En el inspector, una interfaz lleva un pendiente: lo que falta, en una frase.
      if (pending !== undefined) {
        if (pending.trim()) merged.pending = [pending.trim()];
        else delete merged.pending;
      }
      return merged as unknown as NetworkInterface;
    });
    write(next, `interfaces:${index}`);
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid="interfaces">
      <span className="flex items-center justify-between text-[11.5px] font-medium text-fg-subtle">
        Interfaces de red
        <span className="font-normal">Una por cada red del equipo</span>
      </span>
      {interfaces.map((iface, i) => {
        const network = model.elements[iface.network];
        const expanded = open === i;
        return (
          <div key={i} className={cn('rounded-md border border-line', expanded && 'bg-raised')} data-testid={`interface-${i}`}>
            <button
              type="button"
              className="flex h-8 w-full items-center gap-1.5 px-2 text-left font-mono text-[11.5px] text-fg-muted hover:text-fg"
              onClick={() => setOpen(expanded ? null : i)}
              aria-expanded={expanded}
            >
              <span className="font-semibold text-fg">{iface.name}</span>
              <span className="min-w-0 flex-1 truncate">
                {[network?.name ?? `${iface.network} (no existe)`, iface.address].filter(Boolean).join(' · ')}
                {iface.gateway ? ` → gw ${iface.gateway}` : ''}
              </span>
              {iface.pending?.length ? <Clock size={12} className="shrink-0 text-warn" aria-label="Tiene datos pendientes" /> : null}
              <ChevronDown size={12} className={cn('shrink-0 text-fg-subtle transition-transform', expanded && 'rotate-180')} />
            </button>
            {expanded ? (
              <div className="flex flex-col gap-1.5 px-2 pb-2">
                <div className="flex items-center gap-1.5">
                  <div className="w-[76px] shrink-0">
                    <DraftInput value={iface.name} required onCommit={(v) => change(i, { name: v })} aria-label="Nombre de la interfaz" className="h-8 font-mono text-[12px]" data-testid={`interface-name-${i}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Select value={network ? iface.network : undefined} onChange={(v) => v && change(i, { network: v })} options={options} placeholder={network ? undefined : 'Elegí la red'} />
                  </div>
                  <button
                    type="button"
                    aria-label={`Quitar ${iface.name}`}
                    title="Quitar la interfaz"
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg"
                    onClick={() => {
                      setOpen(null);
                      write(interfaces.filter((_, j) => j !== i), `interfaces-${interfaces.length}`);
                    }}
                    data-testid={`interface-remove-${i}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <DraftInput value={iface.address ?? ''} onCommit={(v) => change(i, { address: v })} placeholder="IP" aria-label="IP de la interfaz" className="h-8 font-mono text-[12px]" data-testid={`interface-address-${i}`} />
                  <DraftInput value={iface.gateway ?? ''} onCommit={(v) => change(i, { gateway: v })} placeholder="Sin gateway" aria-label="Puerta de enlace" title={`Puerta de enlace por la que sale. Vacío: la interfaz solo ve su red.${networkGateway(network) ? ` La de esta red es ${networkGateway(network)}` : ''}`} className="h-8 font-mono text-[12px]" data-testid={`interface-gateway-${i}`} />
                </div>
                <DraftInput value={pendingText(iface.pending)} onCommit={(v) => change(i, { pending: v })} placeholder="¿Falta definir algo? IP por asignar…" aria-label="Dato pendiente de la interfaz" className="h-8 text-[12px]" data-testid={`interface-pending-${i}`} />
              </div>
            ) : null}
          </div>
        );
      })}
      {options.length ? (
        <Select
          value={undefined}
          onChange={(v) => {
            if (!v) return;
            setOpen(interfaces.length);
            write([...interfaces, { name: nextInterfaceName(interfaces), network: v }], `interfaces+${interfaces.length}`);
          }}
          options={options}
          placeholder={interfaces.length ? 'Conectar a otra red…' : 'Conectar a una red…'}
        />
      ) : (
        <p className="m-0 text-[11.5px] leading-relaxed text-fg-subtle">Todavía no hay otra red en el modelo: creá un nodo de tipo red o subred y conectalo desde acá.</p>
      )}
    </div>
  );
}

/** Resumen de `NetworkFields`: `10.20.0.0/16 +2 · vpc-0a1b · 3 interfaces`. */
export function networkSummary(el: DeploymentElement): string {
  const addresses = el.addresses ?? [];
  const interfaces = el.kind === 'instance' ? 0 : (el.interfaces?.length ?? 0);
  const vlan = el.kind === 'node' && el.node.vlan ? `VLAN ${el.node.vlan}` : undefined;
  return summarize(vlan, addresses.length ? `${addresses[0]}${addresses.length > 1 ? ` +${addresses.length - 1}` : ''}` : undefined, el.resource, interfaces ? (interfaces === 1 ? '1 interfaz' : `${interfaces} interfaces`) : undefined);
}

function InstanceFields({ el, update }: { el: Extract<Element, { kind: 'instance' }>; update: Update }) {
  const model = useWorkspace((s) => s.model);
  const target = model.elements[el.instance.of];
  const candidates = sortedValues(model.elements).filter((c) => (INSTANCE_OF_KINDS as readonly string[]).includes(c.kind));
  const label = (c: Element) => {
    const sys = c.parent ? model.elements[c.parent] : undefined;
    return sys ? `${c.name} (${sys.name})` : c.name;
  };
  return (
    <>
      <Field label="Despliega">
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <Select value={el.instance.of} onChange={(v) => v && update({ instance: { ...el.instance, of: v } }, 'instance')} options={candidates.map((c) => ({ value: c.id, label: label(c) }))} />
          </div>
          {target ? (
            <button type="button" title={`Ir a ${target.name}`} onClick={() => revealElement(target.id)} className="grid h-8 w-8 place-items-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg">
              <ArrowUpRight size={14} />
            </button>
          ) : null}
        </div>
      </Field>
      <Field label="Réplicas" hint="Pods, procesos o tareas iguales">
        <TextInput
          type="number"
          min={1}
          value={el.instance.replicas ?? ''}
          onChange={(e) => {
            const n = e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : undefined;
            update({ instance: n && n > 1 ? { ...el.instance, replicas: n } : { of: el.instance.of } }, 'instance');
          }}
          placeholder="1"
        />
      </Field>
    </>
  );
}
