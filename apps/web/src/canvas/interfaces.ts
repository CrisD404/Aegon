import { interfacesOf, livesIn, networkGateway, pendingText, routeToward, type Id, type Model, type NetworkInterface, type View } from '@aegon/core';
import { borderPoint, type Pt, type Rect } from './edges/geometry.ts';
import { frameTitleRect } from './frames.ts';

/**
 * Interfaces de red en el lienzo. Cada una es un puerto: una píldora con su nombre y su IP. Si la
 * red está en el lienzo y el equipo no vive adentro, el puerto va enchufado al borde del marco de
 * la red, del lado del equipo, y un cable lo une con él. Si no (el equipo ya está dentro de esa red,
 * o la red no está en este lienzo), el puerto va sobre el borde del propio equipo.
 */

export type PortSide = 'top' | 'right' | 'bottom' | 'left';

export interface Port {
  /** `equipo#posición`: la interfaz dentro de `interfaces`. */
  key: string;
  owner: Id;
  index: number;
  iface: NetworkInterface;
  /** Enchufado a su red (con cable); si no, sobre el borde del equipo. */
  onNetwork: boolean;
  side: PortSide;
  rect: Rect;
  /** Nombre de la red, cuando no está en el lienzo y hay que decir cuál es. */
  networkName?: string;
  /** Cómo dice por dónde sale: `gw 10.20.10.1`, o solo `gw` si es la puerta de enlace que ya muestra su red. */
  gateway?: string;
  /** Lo que falta definir de la interfaz, recortado para el puerto. */
  pending?: string;
  /** Cable del borde del equipo al puerto. */
  cable?: { from: Pt; to: Pt };
}

export const PORT_H = 18;
/** Fuente monoespaciada de 10,5 px. */
const PORT_CHAR_W = 6.35;
const PORT_PAD = 16;
/** Aire entre dos puertos vecinos. */
const PORT_GAP = 5;
/** Lo que un puerto se aparta de las esquinas (redondeadas) del marco. */
const CORNER = 14;
/** Cuánto se mete en el marco un puerto enchufado de costado. */
const PLUG = 10;
/** Aire entre el título de un marco y el puerto que va a su derecha. */
const TITLE_GAP = 14;

export const portKey = (owner: Id, index: number) => `${owner}#${index}`;

/** Largo máximo del pendiente dentro de un puerto. */
const PORT_PENDING_MAX = 26;
/** El reloj que va delante del pendiente. */
const PORT_PENDING_ICON_W = 13;

/** Lo que falta definir de una interfaz, tal como entra en su puerto. */
export function portPending(iface: NetworkInterface): string {
  const text = pendingText(iface.pending);
  return text.length > PORT_PENDING_MAX ? `${text.slice(0, PORT_PENDING_MAX - 1).trimEnd()}…` : text;
}

/**
 * Cómo dice un puerto por dónde sale: `gw 10.20.10.1`, o solo `gw` cuando es la puerta de enlace
 * de su red y el marco de la red ya la muestra (`shown`).
 */
export function portGateway(iface: NetworkInterface, shown?: string): string {
  if (!iface.gateway) return '';
  return shown && shown === iface.gateway ? 'gw' : `gw ${iface.gateway}`;
}

/** Texto de un puerto: `eth0 · 10.20.10.5 → gw 10.20.10.1` (y la red, si no está a la vista). */
export function portText(iface: NetworkInterface, networkName?: string, shownGateway?: string): string {
  const gateway = portGateway(iface, shownGateway);
  return [iface.name, iface.address, networkName, portPending(iface)].filter(Boolean).join(' · ') + (gateway ? ` → ${gateway}` : '');
}

export const portWidth = (text: string, pending = false) => Math.ceil(PORT_PAD + text.length * PORT_CHAR_W + (pending ? PORT_PENDING_ICON_W : 0));

const center = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const clamp = (v: number, min: number, max: number) => (max < min ? (min + max) / 2 : Math.min(max, Math.max(min, v)));

/** ¿La interfaz se enchufa al marco de su red en este lienzo? */
function plugsIntoNetwork(model: Model, view: View, owner: Id, iface: NetworkInterface): boolean {
  return iface.network !== owner && !!view.nodes[iface.network] && model.elements[iface.network]?.kind === 'node' && !livesIn(model, owner, iface.network);
}

/**
 * Dónde se enchufa un puerto de ancho `w` en el marco de la red: el punto del borde más cercano al
 * equipo. `title` es la franja del título del marco: por arriba, el puerto va a su derecha.
 */
function seat(owner: Rect, frame: Rect, w: number, title: Rect): { side: PortSide; rect: Rect } {
  const c = center(owner);
  // Cuánto se separan los dos rectángulos en cada eje (0 si en ese eje se solapan).
  const dx = Math.max(frame.x - (owner.x + owner.w), owner.x - (frame.x + frame.w), 0);
  const dy = Math.max(frame.y - (owner.y + owner.h), owner.y - (frame.y + frame.h), 0);
  // A lo largo del borde, el puerto busca quedar frente al equipo: así el cable sale derecho.
  const facing = (at: number, a0: number, a1: number, b0: number, b1: number) => (Math.max(a0, b0) <= Math.min(a1, b1) ? clamp(at, Math.max(a0, b0), Math.min(a1, b1)) : at);
  const tx = facing(c.x, owner.x, owner.x + owner.w, frame.x, frame.x + frame.w);
  const ty = facing(c.y, owner.y, owner.y + owner.h, frame.y, frame.y + frame.h);
  let side: PortSide;
  if (dx === 0 && dy === 0) {
    // El equipo está dibujado encima de la red sin ser parte de ella: el lado que le queda más cerca.
    const distances: [PortSide, number][] = [
      ['top', c.y - frame.y],
      ['bottom', frame.y + frame.h - c.y],
      ['left', c.x - frame.x],
      ['right', frame.x + frame.w - c.x],
    ];
    side = distances.reduce((best, d) => (d[1] < best[1] ? d : best))[0];
  } else {
    // Arriba o abajo de la red si está más lejos en vertical (o encolumnado con ella); si no, al costado.
    side = dy >= dx ? (c.y < frame.y ? 'top' : 'bottom') : c.x < frame.x ? 'left' : 'right';
  }
  if (side === 'top' || side === 'bottom') {
    const from = side === 'top' ? Math.min(title.x + title.w + TITLE_GAP, frame.x + frame.w - CORNER - w) : frame.x + CORNER;
    const x = clamp(tx, Math.max(from, frame.x + CORNER) + w / 2, frame.x + frame.w - CORNER - w / 2);
    const y = side === 'top' ? frame.y : frame.y + frame.h;
    return { side, rect: { x: x - w / 2, y: y - PORT_H / 2, w, h: PORT_H } };
  }
  // De costado va por fuera, enchufado al borde; si entre el equipo y la red no hay lugar, se mete en el marco.
  const y = clamp(ty, frame.y + CORNER + PORT_H / 2, frame.y + frame.h - CORNER - PORT_H / 2);
  const gap = side === 'left' ? frame.x - (owner.x + owner.w) : owner.x - (frame.x + frame.w);
  const outside = clamp(gap - 18, Math.min(PLUG, w / 2), w - PLUG);
  const x = side === 'left' ? frame.x - outside : frame.x + frame.w + outside - w;
  return { side, rect: { x, y: y - PORT_H / 2, w, h: PORT_H } };
}

/** Separa los puertos que quedaron encimados sobre el mismo lado de un marco. */
function spread(ports: Port[], frames: ReadonlyMap<string, Rect>): void {
  const groups = new Map<string, Port[]>();
  for (const p of ports) {
    if (!p.onNetwork) continue;
    const key = `${p.iface.network}|${p.side}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const frame = frames.get(group[0]!.iface.network);
    if (!frame) continue;
    const horizontal = group[0]!.side === 'top' || group[0]!.side === 'bottom';
    const pos = (p: Port) => (horizontal ? p.rect.x + p.rect.w / 2 : p.rect.y + PORT_H / 2);
    const move = (p: Port, to: number) => {
      if (horizontal) p.rect.x = to - p.rect.w / 2;
      else p.rect.y = to - PORT_H / 2;
    };
    const apart = (a: Port, b: Port) => (horizontal ? (a.rect.w + b.rect.w) / 2 : PORT_H) + PORT_GAP;
    group.sort((a, b) => pos(a) - pos(b) || a.key.localeCompare(b.key));
    for (let i = 1; i < group.length; i++) {
      const least = pos(group[i - 1]!) + apart(group[i - 1]!, group[i]!);
      if (pos(group[i]!) < least) move(group[i]!, least);
    }
    // Si el último se pasó de la esquina, vuelven todos para atrás lo necesario.
    const last = group[group.length - 1]!;
    const end = horizontal ? frame.x + frame.w - CORNER - last.rect.w / 2 : frame.y + frame.h - CORNER - PORT_H / 2;
    if (pos(last) > end) {
      move(last, end);
      for (let i = group.length - 2; i >= 0; i--) {
        const most = pos(group[i + 1]!) - apart(group[i]!, group[i + 1]!);
        if (pos(group[i]!) > most) move(group[i]!, most);
      }
    }
  }
}

/** Punta del puerto que mira hacia afuera del marco: ahí llega el cable. */
function plugPoint(p: Port): Pt {
  const r = p.rect;
  switch (p.side) {
    case 'top':
      return { x: r.x + r.w / 2, y: r.y };
    case 'bottom':
      return { x: r.x + r.w / 2, y: r.y + r.h };
    case 'left':
      return { x: r.x, y: r.y + r.h / 2 };
    default:
      return { x: r.x + r.w, y: r.y + r.h / 2 };
  }
}

/** De dónde sale el cable: el punto del borde del equipo más cercano al puerto, lejos de las esquinas. */
function cableStart(owner: Rect, to: Pt): Pt {
  const inset = Math.min(CORNER, owner.w / 2, owner.h / 2);
  const x = clamp(to.x, owner.x + inset, owner.x + owner.w - inset);
  const y = clamp(to.y, owner.y + inset, owner.y + owner.h - inset);
  const dx = Math.max(owner.x - to.x, to.x - (owner.x + owner.w), 0);
  const dy = Math.max(owner.y - to.y, to.y - (owner.y + owner.h), 0);
  // El puerto quedó encima del equipo: sale hacia él desde el centro.
  if (dx === 0 && dy === 0) return borderPoint(owner, to, 0).point;
  if (dy >= dx) return { x, y: to.y < owner.y ? owner.y : owner.y + owner.h };
  return { x: to.x < owner.x ? owner.x : owner.x + owner.w, y };
}

/** ¿Algún equipo del lienzo tiene interfaces? (Sin ninguna, no hay nada que calcular.) */
export function hasPorts(model: Model, view: View): boolean {
  if (view.level !== 'deployment') return false;
  for (const id of Object.keys(view.nodes)) if (interfacesOf(model.elements[id]).length) return true;
  return false;
}

/** Puertos de un lienzo, ubicados según los rectángulos (absolutos) de sus nodos. */
export function layoutPorts(model: Model, view: View, rects: ReadonlyMap<string, Rect>): Port[] {
  const ports: Port[] = [];
  for (const id of Object.keys(view.nodes)) {
    const interfaces = interfacesOf(model.elements[id]);
    const owner = rects.get(id);
    if (!interfaces.length || !owner) continue;
    const own: Port[] = [];
    interfaces.forEach((iface, index) => {
      const frame = plugsIntoNetwork(model, view, id, iface) ? rects.get(iface.network) : undefined;
      const networkName = view.nodes[iface.network] ? undefined : model.elements[iface.network]?.name;
      // La puerta de enlace de la red ya está en su marco, si la red está a la vista.
      const shown = networkName ? undefined : networkGateway(model.elements[iface.network]);
      const gateway = portGateway(iface, shown);
      const pending = portPending(iface);
      const w = portWidth(portText(iface, networkName, shown), !!pending);
      const base = { key: portKey(id, index), owner: id, index, iface, ...(networkName ? { networkName } : {}), ...(gateway ? { gateway } : {}), ...(pending ? { pending } : {}) };
      if (frame) ports.push({ ...base, onNetwork: true, ...seat(owner, frame, w, frameTitleRect(model.elements[iface.network]!, frame)) });
      else own.push({ ...base, onNetwork: false, side: 'bottom', rect: { x: 0, y: 0, w, h: PORT_H } });
    });
    // Los que van sobre el equipo: en fila sobre su borde de abajo, centrados (otra fila si no entran).
    const rows: Port[][] = [];
    for (const p of own) {
      const row = rows[rows.length - 1];
      const used = row ? row.reduce((sum, q) => sum + q.rect.w + PORT_GAP, 0) : 0;
      if (row && used + p.rect.w <= Math.max(owner.w - CORNER * 2, p.rect.w)) row.push(p);
      else rows.push([p]);
    }
    rows.forEach((row, r) => {
      const total = row.reduce((sum, q) => sum + q.rect.w, 0) + PORT_GAP * (row.length - 1);
      let x = owner.x + owner.w / 2 - total / 2;
      for (const p of row) {
        p.rect.x = x;
        p.rect.y = owner.y + owner.h - PORT_H / 2 + r * (PORT_H + 3);
        x += p.rect.w + PORT_GAP;
        ports.push(p);
      }
    });
  }
  spread(ports, rects);
  for (const p of ports) {
    const owner = rects.get(p.owner);
    if (!p.onNetwork || !owner) continue;
    const to = plugPoint(p);
    p.cable = { from: cableStart(owner, to), to };
  }
  return ports;
}

/**
 * Puerto en el que termina una flecha en vez de en el elemento: el de la interfaz por la que habla
 * con el otro extremo, si está enchufada a su red en este lienzo. La interfaz es del propio
 * elemento o, si es algo que corre dentro de un equipo (una instancia en una VM), de ese equipo:
 * su tráfico sale por ahí.
 */
export function edgePort(model: Model, view: View, end: Id, peer: Id): string | undefined {
  const route = routeToward(model, end, peer);
  // El puerto se dibuja con su equipo: si el equipo no está en el lienzo, no hay puerto.
  if (!route || !view.nodes[route.host]) return undefined;
  const iface = interfacesOf(model.elements[route.host])[route.index]!;
  // Una relación con la propia red no pasa por el puerto: va del equipo al marco.
  if (iface.network === peer || !plugsIntoNetwork(model, view, route.host, iface)) return undefined;
  return portKey(route.host, route.index);
}
