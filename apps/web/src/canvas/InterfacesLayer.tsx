import { useContext, useLayoutEffect, useMemo } from 'react';
import { ViewportPortal, type Node } from '@xyflow/react';
import { Clock } from 'lucide-react';
import type { Model, View } from '@aegon/core';
import { absoluteRects } from './derive.ts';
import { hasPorts, layoutPorts, type Port } from './interfaces.ts';
import { PortsContext } from './ports.ts';
import type { Rect } from './edges/geometry.ts';

const NO_PORTS: Port[] = [];

/** Qué dice el puerto al pasarle el mouse: la interfaz completa, en palabras. */
function portTitle(model: Model, p: Port): string {
  const network = model.elements[p.iface.network]?.name ?? p.iface.network;
  return [
    `${p.iface.name} de ${model.elements[p.owner]?.name ?? p.owner}`,
    `Red: ${network}`,
    p.iface.address ? `IP: ${p.iface.address}` : 'Sin IP cargada',
    p.iface.gateway ? `Sale por la puerta de enlace ${p.iface.gateway}` : 'Sin puerta de enlace: solo ve su red',
    ...(p.iface.pending?.length ? [`Pendiente de definir: ${p.iface.pending.join(' · ')}`] : []),
  ].join('\n');
}

/**
 * Interfaces de red del lienzo: los puertos y el cable que une cada uno con su equipo. No son
 * relaciones: no se seleccionan ni se conectan; un click en un puerto selecciona al equipo.
 */
export function InterfacesLayer({ model, view, nodes, onPick }: { model: Model; view: View; nodes: readonly Node[]; onPick?: (owner: string) => void }) {
  const store = useContext(PortsContext);
  const active = useMemo(() => hasPorts(model, view), [model, view]);
  const ports = useMemo(() => (active ? layoutPorts(model, view, absoluteRects(nodes.filter((n) => n.type !== 'boundary'))) : NO_PORTS), [active, model, view, nodes]);
  const selected = useMemo(() => new Set(nodes.filter((n) => n.selected).map((n) => n.id)), [nodes]);

  // Las flechas que terminan en un puerto leen de acá dónde está.
  useLayoutEffect(() => {
    store?.set(new Map(ports.filter((p) => p.onNetwork).map((p): [string, Rect] => [p.key, p.rect])));
  }, [ports, store]);

  if (!ports.length) return null;
  return (
    <ViewportPortal>
      <svg className="c4-cables" aria-hidden>
        {ports.map((p) =>
          p.cable ? (
            <g key={p.key} data-selected={selected.has(p.owner) || undefined}>
              <line className="c4-cable" x1={p.cable.from.x} y1={p.cable.from.y} x2={p.cable.to.x} y2={p.cable.to.y} />
              <circle className="c4-cable__end" cx={p.cable.from.x} cy={p.cable.from.y} r={2.5} />
            </g>
          ) : null,
        )}
      </svg>
      {ports.map((p) => (
        <div
          key={p.key}
          className="c4-port nodrag nopan"
          data-on-network={p.onNetwork || undefined}
          data-routed={p.iface.gateway ? '' : undefined}
          data-pending={p.pending ? '' : undefined}
          data-selected={selected.has(p.owner) || undefined}
          data-testid={`port-${p.key}`}
          title={portTitle(model, p)}
          style={{ left: p.rect.x, top: p.rect.y, width: p.rect.w, height: p.rect.h }}
          onClick={onPick ? () => onPick(p.owner) : undefined}
        >
          <b>{p.iface.name}</b>
          {p.iface.address ? <span>{` · ${p.iface.address}`}</span> : null}
          {p.networkName ? <span className="c4-port__net">{` · ${p.networkName}`}</span> : null}
          {p.pending ? (
            <>
              <span>{' · '}</span>
              <span className="c4-port__pending">
                <Clock size={10} strokeWidth={2.25} aria-hidden />
                {p.pending}
              </span>
            </>
          ) : null}
          {p.gateway ? <span className="c4-port__gw">{` → ${p.gateway}`}</span> : null}
        </div>
      ))}
    </ViewportPortal>
  );
}
