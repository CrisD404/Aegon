import { ancestorsOf, sortedValues, type Model } from '../model/index.ts';
import type { Id, Policy, Relation } from '../schema/index.ts';
import { relationBack, relationChannels, type RelationChannel } from '../catalog/index.ts';
import type { Diagnostic } from './index.ts';

/**
 * Política de los flujos: lo que no cierra entre lo que se permite y lo que se deniega.
 *
 * Una denegación entre dos cosas (dos redes, dos zonas, dos equipos) vale para todo lo que tienen
 * adentro: si además hay un flujo abierto entre algo de un lado y algo del otro, uno de los dos está
 * mal y se avisa. Sin protocolos, la denegación niega todo; con protocolos, solo esos.
 */

const isOpen = (policy: Policy) => policy !== 'denied' && policy !== 'disabled';

/** Un sentido de una relación con los protocolos que lleva en ese sentido. */
interface Way {
  from: Id;
  to: Id;
  channels: RelationChannel[];
}

/** Los sentidos de una relación: la ida y, si es bidireccional, la vuelta (con lo suyo o lo mismo que la ida). */
function waysOf(rel: Relation): Way[] {
  const forward = relationChannels(rel);
  const ways: Way[] = [{ from: rel.from, to: rel.to, channels: forward }];
  if (rel.direction === 'bidirectional') {
    const back = relationBack(rel);
    const returning = back ? relationChannels(back) : [];
    ways.push({ from: rel.to, to: rel.from, channels: returning.length ? returning : forward });
  }
  return ways;
}

export function policyDiagnostics(model: Model): Diagnostic[] {
  const out: Diagnostic[] = [];
  const relations = sortedValues(model.relations).filter((r) => model.elements[r.from] && model.elements[r.to]);
  const within = new Map<Id, Set<Id>>();
  const scopeOf = (id: Id): Set<Id> => {
    let set = within.get(id);
    if (!set) within.set(id, (set = new Set([id, ...ancestorsOf(model, id).map((a) => a.id)])));
    return set;
  };

  // Lo que cada denegación niega, por sentido.
  const denials: { rel: Relation; from: Id; to: Id; all: boolean; protocols: Set<string>; ports: Set<number> }[] = [];
  for (const rel of relations) {
    const own = rel.policy ?? 'allowed';
    for (const way of waysOf(rel)) {
      const denied = way.channels.filter((c) => (c.policy ?? own) === 'denied');
      const all = !way.channels.length && own === 'denied';
      if (!all && !denied.length) continue;
      denials.push({ rel, from: way.from, to: way.to, all, protocols: new Set(denied.flatMap((c) => (c.id ? [c.id] : []))), ports: new Set(denied.flatMap((c) => c.ports)) });
    }
  }

  for (const rel of relations) {
    const own = rel.policy ?? 'allowed';
    const entity = { type: 'relation' as const, id: rel.id };
    const from = model.elements[rel.from]!;
    const to = model.elements[rel.to]!;

    // Condicional sin condición: falta decir cuándo vale.
    const unconditioned = (rel.policy === 'conditional' && !rel.when) || [...relationChannels(rel), ...relationChannels(relationBack(rel) ?? {})].some((c) => c.policy === 'conditional' && !c.when && !rel.when);
    if (unconditioned) out.push({ severity: 'warning', code: 'conditional-without-when', message: `"${from.name}" → "${to.name}" es condicional pero no dice cuándo vale (when)`, entity });

    if (!denials.length) continue;
    const reported = new Set<Id>();
    for (const way of waysOf(rel)) {
      const open = way.channels.filter((c) => isOpen(c.policy ?? own));
      // Sin protocolos declarados pasa "algo": cuenta si la relación está abierta.
      if (way.channels.length ? !open.length : !isOpen(own)) continue;
      for (const denial of denials) {
        if (denial.rel.id === rel.id || reported.has(denial.rel.id)) continue;
        if (!scopeOf(way.from).has(denial.from) || !scopeOf(way.to).has(denial.to)) continue;
        // La misma pareja es la propia denegación vista desde su otra relación: no hay nada adentro.
        if (way.from === denial.from && way.to === denial.to) continue;
        const clash = denial.all || open.some((c) => (c.id && denial.protocols.has(c.id)) || c.ports.some((p) => denial.ports.has(p)));
        if (!clash) continue;
        reported.add(denial.rel.id);
        const a = model.elements[denial.from]!;
        const b = model.elements[denial.to]!;
        const what = denial.rel.label ? ` ("${denial.rel.label}")` : '';
        out.push({
          severity: 'warning',
          code: 'denied-transit',
          message: `"${model.elements[way.from]!.name}" → "${model.elements[way.to]!.name}" está abierto, pero el tráfico de "${a.name}" a "${b.name}" está denegado${what}`,
          entity,
        });
      }
    }
  }
  return out;
}
