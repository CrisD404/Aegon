import { useId } from 'react';
import { zoneLabel } from '@aegon/core';
import { Field, TextInput } from './primitives.tsx';

/** Zona de confianza en el título de un marco: `Zona Restringida`. */
export function ZoneChip({ zone }: { zone: string | undefined }) {
  return zone?.trim() ? (
    <span className="c4-zone" title="Zona de confianza" data-testid="zone">
      {zoneLabel(zone)}
    </span>
  ) : null;
}

/** Zona de confianza de un nodo o un grupo, con las que ya usa el modelo como sugerencia. */
export function ZoneField({ value, zones, onChange }: { value: string | undefined; zones: readonly string[]; onChange: (zone: string | null) => void }) {
  const listId = useId();
  return (
    <Field label="Zona de confianza" hint="Se ve en el título">
      <TextInput value={value ?? ''} onChange={(e) => onChange(e.target.value.trim() ? e.target.value : null)} list={listId} placeholder="Restringida, DMZ, Gestión…" maxLength={60} data-testid="zone-input" />
      <datalist id={listId}>
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
    </Field>
  );
}
