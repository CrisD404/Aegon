import { sortedValues, type Model } from '@aegon/core';

/** Zonas de confianza que ya usa el modelo, para sugerirlas al escribir otra. */
export function zonesOf(model: Model): string[] {
  const zones = new Set<string>();
  for (const el of sortedValues(model.elements)) if ((el.kind === 'node' || el.kind === 'group') && el.zone) zones.add(el.zone);
  return [...zones].sort((a, b) => a.localeCompare(b));
}
