import { ancestorsOf, descendantsOf, sortedValues, type Model } from '../model/index.ts';
import type { Element, Id, NetworkInterface } from '../schema/index.ts';
import type { Diagnostic } from '../rules/index.ts';

/**
 * Red de un despliegue: interfaces de los equipos y las cuentas con direcciones (IPv4 y CIDR) que
 * hacen falta para avisar cuando algo no cierra.
 */

/** Interfaces de red de un elemento (solo los nodos y la infraestructura las tienen). */
export function interfacesOf(el: Element | undefined): readonly NetworkInterface[] {
  return el && (el.kind === 'node' || el.kind === 'infra') ? (el.interfaces ?? []) : [];
}

/** ¿El equipo está dentro de esa red (es uno de sus ancestros)? Ahí la interfaz no necesita cable. */
export function livesIn(model: Model, id: Id, network: Id): boolean {
  return ancestorsOf(model, id).some((a) => a.id === network);
}

/**
 * Equipo por cuyas interfaces sale a la red un elemento: él mismo si las tiene o, si no, el más
 * cercano de los que lo contienen (la VM donde corre una instancia). Null si ninguno las tiene.
 */
export function networkHost(model: Model, id: Id): Id | null {
  if (interfacesOf(model.elements[id]).length) return id;
  return ancestorsOf(model, id).find((a) => interfacesOf(a).length)?.id ?? null;
}

/**
 * Redes en las que un equipo está por una interfaz: la de cada interfaz y, si esa es una subred,
 * las redes que la contienen (la VPC de la subred), porque dentro de ellas el tráfico tampoco sale.
 */
export function pluggedNetworks(model: Model, host: Id): Set<Id> {
  const out = new Set<Id>();
  for (const iface of interfacesOf(model.elements[host])) {
    out.add(iface.network);
    for (const a of ancestorsOf(model, iface.network)) {
      if (a.kind !== 'node' || (a.node.type !== 'network' && a.node.type !== 'subnet')) break;
      out.add(a.id);
    }
  }
  return out;
}

/** IPv4 como número, o null si el texto no es una (`10.20.10.5`; acepta el prefijo `/24` detrás). */
export function parseIpv4(text: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/\d{1,2})?$/.exec(text.trim());
  if (!m) return null;
  const parts = m.slice(1, 5).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return parts[0]! * 2 ** 24 + parts[1]! * 2 ** 16 + parts[2]! * 2 ** 8 + parts[3]!;
}

export interface Cidr {
  /** Primera dirección del bloque. */
  base: number;
  bits: number;
}

/** Bloque CIDR IPv4 (`10.20.10.0/24`), o null si el texto no lo es. */
export function parseCidr(text: string): Cidr | null {
  const m = /^([\d.]+)\/(\d{1,2})$/.exec(text.trim());
  if (!m) return null;
  const ip = parseIpv4(m[1]!);
  const bits = Number(m[2]);
  if (ip === null || bits > 32) return null;
  const size = 2 ** (32 - bits);
  return { base: Math.floor(ip / size) * size, bits };
}

export function ipInCidr(ip: number, cidr: Cidr): boolean {
  return ip >= cidr.base && ip < cidr.base + 2 ** (32 - cidr.bits);
}

/** Bloques CIDR que declara una red entre sus direcciones. */
export function networkCidrs(el: Element | undefined): Cidr[] {
  const addresses = el && 'addresses' in el ? (el.addresses ?? []) : [];
  return addresses.flatMap((a) => parseCidr(a) ?? []);
}

/** Nombre para la próxima interfaz: sigue la serie de las que ya hay (`eth0`, `eth1`… o `port1`, `port2`…). */
export function nextInterfaceName(interfaces: readonly NetworkInterface[]): string {
  const taken = new Set(interfaces.map((i) => i.name));
  const last = [...interfaces].reverse().find((i) => /\d+$/.test(i.name));
  const prefix = last ? last.name.replace(/\d+$/, '') : 'eth';
  let n = last ? Number(/\d+$/.exec(last.name)![0]) + 1 : 0;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Redes a las que se puede conectar un equipo: los otros nodos, con las redes y subredes primero. */
export function networkCandidates(model: Model, id: Id): Extract<Element, { kind: 'node' }>[] {
  const own = new Set<Id>([id, ...descendantsOf(model, id)]);
  const rank = (el: Extract<Element, { kind: 'node' }>) => (el.node.type === 'subnet' ? 0 : el.node.type === 'network' ? 1 : 2);
  return sortedValues(model.elements)
    .filter((el): el is Extract<Element, { kind: 'node' }> => el.kind === 'node' && !own.has(el.id))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/**
 * Interfaz por la que un equipo habla con otro elemento: la de la red que comparten (el otro está
 * dentro de esa red o tiene una interfaz en ella, suya o del equipo donde corre) o, si no comparten
 * ninguna, la única que tiene puerta de enlace. Devuelve su posición en `interfaces`, o null si no
 * hay una sola respuesta o si el otro corre dentro del equipo (se hablan sin salir a la red).
 */
export function interfaceToward(model: Model, owner: Id, peer: Id): number | null {
  const interfaces = interfacesOf(model.elements[owner]);
  if (!interfaces.length || livesIn(model, peer, owner)) return null;
  const peerHost = networkHost(model, peer);
  const reach = new Set<Id>([peer, ...ancestorsOf(model, peer).map((a) => a.id), ...interfacesOf(peerHost ? model.elements[peerHost] : undefined).map((i) => i.network)]);
  // Las redes que los dos tienen por arriba (el datacenter que los contiene a ambos) no dicen nada.
  for (const a of ancestorsOf(model, owner)) reach.delete(a.id);
  const shared = interfaces.flatMap((i, index) => (reach.has(i.network) ? [index] : []));
  if (shared.length === 1) return shared[0]!;
  if (shared.length > 1) return null;
  const routed = interfaces.flatMap((i, index) => (i.gateway ? [index] : []));
  return routed.length === 1 ? routed[0]! : null;
}

/**
 * Por dónde sale a la red lo que un elemento habla con otro: el equipo que tiene las interfaces (él
 * mismo o, si es algo que corre adentro, el que lo contiene) y cuál de ellas usa. Null si no hay
 * equipo con interfaces, si no hay una sola respuesta o si los dos corren en el mismo equipo.
 */
export function routeToward(model: Model, id: Id, peer: Id): { host: Id; index: number } | null {
  const host = networkHost(model, id);
  if (!host || peer === host) return null;
  const index = interfaceToward(model, host, peer);
  return index === null ? null : { host, index };
}

/** Puerta de enlace por defecto de una red (`node.gateway`). */
export function networkGateway(el: Element | undefined): string | undefined {
  return el?.kind === 'node' ? el.node.gateway : undefined;
}

/** Avisos sobre las interfaces de red: redes que no existen, direcciones fuera de su red y rutas dudosas. */
export function interfaceDiagnostics(model: Model): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const el of sortedValues(model.elements)) {
    // La puerta de enlace de una red tiene que ser una dirección de la red.
    const own = networkGateway(el);
    const ownIp = own ? parseIpv4(own) : null;
    const ownCidrs = networkCidrs(el);
    if (ownIp !== null && ownCidrs.length && !ownCidrs.some((c) => ipInCidr(ownIp, c))) {
      out.push({
        severity: 'warning',
        code: 'network-gateway-outside',
        message: `La puerta de enlace de "${el.name}" (${own}) está fuera de su red (${(el.kind === 'node' ? (el.addresses ?? []) : []).filter((a) => parseCidr(a)).join(', ')})`,
        entity: { type: 'element', id: el.id },
      });
    }
    const interfaces = interfacesOf(el);
    if (!interfaces.length) continue;
    const entity = { type: 'element' as const, id: el.id };
    const names = new Set<string>();
    const inside = new Set<Id>(descendantsOf(model, el.id));
    for (const iface of interfaces) {
      const label = `La interfaz ${iface.name} de "${el.name}"`;
      if (names.has(iface.name)) out.push({ severity: 'warning', code: 'interface-duplicate-name', message: `"${el.name}" tiene dos interfaces llamadas ${iface.name}`, entity });
      names.add(iface.name);
      const network = model.elements[iface.network];
      if (!network) {
        out.push({ severity: 'error', code: 'interface-missing-network', message: `${label} está en la red "${iface.network}", que no existe`, entity });
        continue;
      }
      if (network.kind !== 'node' || network.id === el.id || inside.has(network.id)) {
        const why = network.id === el.id ? 'es el mismo equipo' : inside.has(network.id) ? 'está dentro del equipo' : `es un ${network.kind}, no una red`;
        out.push({ severity: 'error', code: 'interface-invalid-network', message: `${label} apunta a "${network.name}", que ${why}`, entity });
        continue;
      }
      if (el.environments && network.environments && !el.environments.some((e) => network.environments!.includes(e))) {
        out.push({ severity: 'warning', code: 'interface-environment-mismatch', message: `${label} está en "${network.name}", que no existe en sus ambientes`, entity });
      }
      const cidrs = networkCidrs(network);
      if (!cidrs.length) continue;
      const outside = (text: string | undefined) => {
        const ip = text ? parseIpv4(text) : null;
        return ip !== null && !cidrs.some((c) => ipInCidr(ip, c));
      };
      const block = network.addresses!.filter((a) => parseCidr(a)).join(', ');
      if (outside(iface.address)) {
        out.push({ severity: 'warning', code: 'interface-address-outside', message: `${label} tiene la IP ${iface.address}, fuera de "${network.name}" (${block})`, entity });
      }
      if (outside(iface.gateway)) {
        out.push({ severity: 'warning', code: 'interface-gateway-outside', message: `${label} sale por ${iface.gateway}, que no es de "${network.name}" (${block})`, entity });
      }
    }
    const routed = interfaces.filter((i) => i.gateway);
    if (routed.length > 1) {
      out.push({
        severity: 'warning',
        code: 'interface-multiple-gateways',
        message: `"${el.name}" tiene puerta de enlace en ${routed.length} interfaces (${routed.map((i) => i.name).join(', ')}): el tráfico puede salir por una y volver por otra`,
        entity,
      });
    }
  }
  return out;
}
