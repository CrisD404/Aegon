import { sortedValues, type Model } from '@aegon/core';

/**
 * Altas de amenazas y controles desde un solo campo: se escribe el ID y el título seguidos
 * ("T-07 Movimiento lateral") o solo el título, y el ID sale de la serie del modelo.
 */

/** Un ID de modelado de amenazas al principio del texto: letras, guion opcional y número (`T-07`, `C2`, `FW-0142`). */
const ID_FIRST = /^([A-Za-z]{1,6}-?\d{1,5}[A-Za-z]?)(?:\s*[:·]\s*|\s+-\s+|\s+)(.+)$/;
const ID_ONLY = /^[A-Za-z]{1,6}-?\d{1,5}[A-Za-z]?$/;

/** Lo que se escribió, separado en ID (si lo trae) y título. `null` si no hay nada. */
export function parseEntry(text: string): { id?: string; title: string } | null {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  if (ID_ONLY.test(clean)) return { id: clean, title: '' };
  const m = ID_FIRST.exec(clean);
  return m ? { id: m[1]!, title: m[2]!.trim() } : { title: clean };
}

/** IDs de amenazas (`threats`) o de controles (`controls`) que ya usa el modelo. */
export function securityIds(model: Model, field: 'threats' | 'controls'): string[] {
  const ids = new Set<string>();
  for (const e of [...sortedValues(model.elements), ...sortedValues(model.relations)]) for (const x of e[field] ?? []) ids.add(x.id);
  return [...ids];
}

/** El siguiente ID de la serie (`T-08` después de `T-07`), con dos dígitos. */
export function nextSecurityId(prefix: string, taken: readonly string[]): string {
  const pattern = new RegExp(`^${prefix}-?(\\d+)$`, 'i');
  const max = taken.reduce((top, id) => Math.max(top, Number(pattern.exec(id)?.[1] ?? 0)), 0);
  let n = max + 1;
  while (taken.includes(`${prefix}-${String(n).padStart(2, '0')}`)) n += 1;
  return `${prefix}-${String(n).padStart(2, '0')}`;
}

/** Zonas de confianza que ya usa el modelo, para sugerirlas al escribir otra. */
export function zonesOf(model: Model): string[] {
  const zones = new Set<string>();
  for (const el of sortedValues(model.elements)) if ((el.kind === 'node' || el.kind === 'group') && el.zone) zones.add(el.zone);
  return [...zones].sort((a, b) => a.localeCompare(b));
}
