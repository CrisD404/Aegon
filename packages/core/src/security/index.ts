import { relationBack } from '../catalog/index.ts';
import { sortedValues, type Model } from '../model/index.ts';
import type { Diagnostic } from '../rules/index.ts';
import type { Control, Id, Relation, Risk, Threat } from '../schema/index.ts';

/**
 * Trazabilidad con un modelado de amenazas: los identificadores visibles de un flujo (`refs`), las
 * amenazas y los controles que el modelo registra sobre un elemento o una relación, y la zona de
 * confianza de un nodo o un grupo. Aegon no hace el modelado: guarda dónde cae cada cosa.
 */

/** Lo que puede llevar amenazas y controles: cualquier elemento o relación. */
export interface Secured {
  threats?: readonly Threat[];
  controls?: readonly Control[];
}

/** Severidad de una amenaza, como se dice de ella: "alta", "crítica". */
export const SEVERITY_LABEL: Readonly<Record<Risk, string>> = { low: 'Baja', medium: 'Media', high: 'Alta', critical: 'Crítica' };

/** Una amenaza alta o crítica que no tiene ningún control: lo que el lienzo marca en rojo. */
export function isOpenThreat(threat: Threat): boolean {
  return (threat.severity === 'high' || threat.severity === 'critical') && !threat.controls?.length;
}

/** El escudo de un elemento o una relación: cuántas amenazas tiene, cuántos controles aplica. */
export interface ShieldMark {
  threats: number;
  controls: number;
  /** Alguna amenaza alta o crítica no tiene control. */
  open: boolean;
}

/** Escudo de algo, o `undefined` si no tiene amenazas ni controles. */
export function shieldOf(entity: Secured): ShieldMark | undefined {
  const threats = entity.threats?.length ?? 0;
  const controls = entity.controls?.length ?? 0;
  if (!threats && !controls) return undefined;
  return { threats, controls, open: !!entity.threats?.some(isOpenThreat) };
}

/** Lo que dice el escudo en pocas palabras: `2 amenazas`, `1 amenaza sin control`, `3 controles`. */
export function shieldText(mark: ShieldMark): string {
  if (!mark.threats) return mark.controls === 1 ? '1 control' : `${mark.controls} controles`;
  const count = mark.threats === 1 ? '1 amenaza' : `${mark.threats} amenazas`;
  return mark.open ? `${count}, alguna alta o crítica sin control` : count;
}

/** Una amenaza en un renglón: `T-07 · Movimiento lateral (alta) → C-02`. */
export function threatLine(threat: Threat): string {
  const severity = threat.severity ? ` (${SEVERITY_LABEL[threat.severity].toLowerCase()})` : '';
  const controls = threat.controls?.length ? ` → ${threat.controls.join(', ')}` : isOpenThreat(threat) ? ' → sin control' : '';
  return `${threat.id} · ${threat.title}${severity}${controls}`;
}

/** Detalle del escudo, un renglón por amenaza y por control (para el título de la marca). */
export function shieldLines(entity: Secured): string[] {
  const lines: string[] = [];
  if (entity.threats?.length) lines.push('Amenazas:', ...entity.threats.map((t) => `· ${threatLine(t)}`));
  if (entity.controls?.length) lines.push('Controles:', ...entity.controls.map((c) => `· ${c.id} · ${c.title}`));
  return lines;
}

/** Cómo se lee la zona de confianza de un marco: `Zona Restringida` (sin repetir "zona"). */
export function zoneLabel(zone: string): string {
  const text = zone.trim();
  return /^zona\b/i.test(text) ? text : `Zona ${text}`;
}

type ProtocolEntry = NonNullable<Relation['protocols']>[number];
const entryRefs = (entries: readonly ProtocolEntry[] | undefined): string[] => (entries ?? []).flatMap((p) => (typeof p === 'string' ? [] : (p.refs ?? [])));

/**
 * Todos los identificadores visibles de una relación: los suyos y los de cada protocolo, de la ida
 * y de la vuelta, sin repetir. Es por lo que se la busca.
 */
export function relationRefs(rel: Pick<Relation, 'refs' | 'protocols' | 'direction' | 'back'>): string[] {
  return [...new Set([...(rel.refs ?? []), ...entryRefs(rel.protocols), ...entryRefs(relationBack(rel)?.protocols)])];
}

/** Dónde está algo del modelo: un elemento o una relación, con un nombre legible. */
export interface SecuredRef {
  entity: { type: 'element' | 'relation'; id: Id };
  /** `Firewall perimetral`, `Sonda de monitoreo → Cajeros`. */
  name: string;
}

function securedEntities(model: Model): (SecuredRef & { value: Secured })[] {
  const out: (SecuredRef & { value: Secured })[] = [];
  for (const el of sortedValues(model.elements)) out.push({ entity: { type: 'element', id: el.id }, name: el.name, value: el });
  for (const rel of sortedValues(model.relations)) {
    out.push({ entity: { type: 'relation', id: rel.id }, name: `${model.elements[rel.from]?.name ?? rel.from} → ${model.elements[rel.to]?.name ?? rel.to}`, value: rel });
  }
  return out;
}

/** Un control y dónde se aplica. */
export interface ControlUse extends SecuredRef {
  control: Control;
}

/**
 * Los controles del modelo por ID. Un control se declara donde se aplica (el firewall, la regla, la
 * VM) y una amenaza de cualquier parte del modelo puede apuntarlo; el mismo ID puede estar en
 * varios lugares cuando el control se aplica en todos.
 */
export function controlIndex(model: Model): Map<string, ControlUse[]> {
  const index = new Map<string, ControlUse[]>();
  for (const { entity, name, value } of securedEntities(model)) {
    for (const control of value.controls ?? []) {
      const uses = index.get(control.id) ?? [];
      uses.push({ control, entity, name });
      index.set(control.id, uses);
    }
  }
  return index;
}

/** Una amenaza del modelo, con dónde cae y qué la mitiga. */
export interface ThreatFinding extends SecuredRef {
  id: string;
  title: string;
  severity?: Risk;
  /** Controles a los que apunta. */
  controls: string[];
  /** De esos, los que ningún elemento ni relación declara. */
  missing: string[];
  /** Alta o crítica y sin control. */
  open: boolean;
}

/** Todas las amenazas del modelo, en orden: las de los elementos y las de las relaciones. */
export function findThreats(model: Model): ThreatFinding[] {
  const controls = controlIndex(model);
  const out: ThreatFinding[] = [];
  for (const { entity, name, value } of securedEntities(model)) {
    for (const threat of value.threats ?? []) {
      const ids = threat.controls ?? [];
      out.push({
        entity,
        name,
        id: threat.id,
        title: threat.title,
        ...(threat.severity ? { severity: threat.severity } : {}),
        controls: [...ids],
        missing: ids.filter((id) => !controls.has(id)),
        open: isOpenThreat(threat),
      });
    }
  }
  return out;
}

/**
 * Avisos de trazabilidad: una amenaza que apunta a un control que nadie declara, y una amenaza alta
 * o crítica que no tiene ningún control. Son avisos: el modelo sigue valiendo.
 */
export function securityDiagnostics(model: Model): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const t of findThreats(model)) {
    for (const id of t.missing) {
      out.push({
        severity: 'warning',
        code: 'threat-control-missing',
        message: `La amenaza ${t.id} de "${t.name}" apunta al control "${id}", que ningún elemento ni relación declara en \`controls\``,
        entity: t.entity,
      });
    }
    if (t.open) {
      out.push({
        severity: 'warning',
        code: 'threat-uncontrolled',
        message: `La amenaza ${t.id} de "${t.name}" es ${SEVERITY_LABEL[t.severity!].toLowerCase()} y no tiene ningún control`,
        entity: t.entity,
      });
    }
  }
  return out;
}
