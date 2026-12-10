import { useId, useState } from 'react';
import { ChevronRight, Shield, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { RISKS, SEVERITY_LABEL, controlIndex, isOpenThreat, shieldLines, shieldOf, shieldText, zoneLabel, type Control, type Element, type Model, type Secured, type ShieldMark, type Threat } from '@aegon/core';
import { nextSecurityId, parseEntry, securityIds } from '../lib/security.ts';
import { PendingMark } from './Pending.tsx';
import { Field, Segmented, TagInput, TextInput, cn } from './primitives.tsx';

/**
 * Trazabilidad con un modelado de amenazas, a la vista: el escudo de un elemento o una relación
 * (cuántas amenazas tiene; rojo si alguna alta o crítica no tiene control; verde con tilde cuando
 * solo aplica controles), la zona de confianza de un marco y, en el inspector, el detalle.
 */

/** Escudo con su número. `open`: alguna amenaza alta o crítica sin control. */
export function ShieldBadge({ mark, title, id, className }: { mark: ShieldMark; title?: string; id?: string; className?: string }) {
  const Icon = !mark.threats ? ShieldCheck : mark.open ? ShieldAlert : Shield;
  return (
    <span className={cn('c4-shield', className)} data-tone={!mark.threats ? 'ok' : mark.open ? 'open' : undefined} title={title} data-testid={id ? `shield-${id}` : undefined}>
      <Icon size={10} strokeWidth={2.25} aria-hidden />
      <span>{mark.threats || mark.controls}</span>
    </span>
  );
}

/** Lo que dice el escudo al pasar el mouse: el resumen y, abajo, cada amenaza y cada control. */
export const shieldTitle = (entity: Secured, mark: ShieldMark) => [shieldText(mark), ...shieldLines(entity)].join('\n');

/** Escudo de un elemento o una relación; sin amenazas ni controles no dibuja nada. */
export function ThreatMark({ entity, id, className }: { entity: Secured; id?: string; className?: string }) {
  const mark = shieldOf(entity);
  return mark ? <ShieldBadge mark={mark} title={shieldTitle(entity, mark)} id={id} className={className} /> : null;
}

/** Zona de confianza en el título de un marco: `Zona Restringida`. */
export function ZoneChip({ zone }: { zone: string | undefined }) {
  return zone?.trim() ? (
    <span className="c4-zone" title="Zona de confianza" data-testid="zone">
      {zoneLabel(zone)}
    </span>
  ) : null;
}

/** Marcas sobre el borde de arriba de una tarjeta, a la derecha: el escudo y lo pendiente. */
export function CornerMarks({ el }: { el: Element }) {
  if (!el.pending?.length && !shieldOf(el)) return null;
  return (
    <span className="c4-corner">
      <ThreatMark entity={el} id={el.id} />
      <PendingMark items={el.pending} id={el.id} />
    </span>
  );
}

const INPUT = 'h-7 min-w-0 rounded-sm border text-[12.5px] text-fg outline-none placeholder:text-fg-subtle focus:border-accent focus:bg-raised';
/** Campo que parece texto hasta que se lo toca. */
const QUIET_INPUT = `${INPUT} border-transparent bg-transparent px-1 hover:border-line`;
/** Campo con su caja a la vista. */
const BOXED_INPUT = `${INPUT} border-line bg-raised px-2`;

/** Texto que se guarda al salir del campo o con Enter; Esc lo deja como estaba. */
function Draft({ value, onCommit, boxed, className, ...rest }: { value: string; onCommit: (v: string) => void; boxed?: boolean } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      {...rest}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const text = draft?.trim();
        setDraft(null);
        if (text !== undefined && text !== value) onCommit(text);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft(null);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
      className={cn(boxed ? BOXED_INPUT : QUIET_INPUT, className)}
    />
  );
}

/** Alta en un solo campo: "T-07 Movimiento lateral" o solo el título. */
function AddEntry({ placeholder, label, testId, onAdd }: { placeholder: string; label: string; testId: string; onAdd: (text: string) => boolean }) {
  const [draft, setDraft] = useState('');
  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onAdd(draft)) setDraft('');
        if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft('');
          (e.target as HTMLInputElement).blur();
        }
      }}
      onBlur={() => {
        if (onAdd(draft)) setDraft('');
      }}
      placeholder={placeholder}
      aria-label={label}
      className={BOXED_INPUT}
      data-testid={testId}
    />
  );
}

/**
 * Amenazas y controles de un elemento o una relación. Cada amenaza es un renglón (severidad, ID y
 * título) que se abre para ver qué la mitiga; cada control, su ID y su título. Se suman escribiendo
 * en un solo campo: no hay formulario.
 */
export function SecurityFields({ entity, model, update }: { entity: Secured; model: Model; update: (patch: { threats?: Threat[] | null; controls?: Control[] | null }, field: string) => void }) {
  const threats = entity.threats ?? [];
  const controls = entity.controls ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const known = controlIndex(model);
  const setThreats = (next: Threat[]) => update({ threats: next.length ? next : null }, `threats-${next.length}`);
  const setControls = (next: Control[]) => update({ controls: next.length ? next : null }, `controls-${next.length}`);
  const changeThreat = (i: number, patch: Partial<Threat>) =>
    setThreats(
      threats.map((t, j) => {
        if (j !== i) return t;
        const next = { ...t, ...patch };
        if (!next.severity) delete next.severity;
        if (!next.controls?.length) delete next.controls;
        return next;
      }),
    );
  const addThreat = (text: string) => {
    const entry = parseEntry(text);
    if (!entry?.title) return false;
    const id = entry.id ?? nextSecurityId('T', securityIds(model, 'threats'));
    if (threats.some((t) => t.id === id)) return false;
    setThreats([...threats, { id, title: entry.title }]);
    setOpen(id);
    return true;
  };
  const addControl = (text: string) => {
    const entry = parseEntry(text);
    if (!entry) return false;
    const id = entry.id ?? nextSecurityId('C', securityIds(model, 'controls'));
    // El mismo control puede aplicarse en varios lugares: con solo el ID, toma el título que ya tiene.
    const title = entry.title || known.get(id)?.[0]?.control.title;
    if (!title || controls.some((c) => c.id === id)) return false;
    setControls([...controls, { id, title }]);
    return true;
  };
  const suggestControls = (q: string) =>
    [...known.entries()]
      .filter(([id, uses]) => `${id} ${uses[0]!.control.title}`.toLowerCase().includes(q.toLowerCase()))
      .slice(0, 12)
      .map(([id, uses]) => ({ value: id, label: id, hint: uses[0]!.control.title }));

  return (
    <>
      <Field label="Amenazas" hint="Del modelado de amenazas">
        <div className="flex flex-col gap-1" data-testid="threats">
          {threats.map((t, i) => {
            const expanded = open === t.id;
            const missing = (t.controls ?? []).filter((c) => !known.has(c));
            return (
              <div key={t.id} className={cn('flex flex-col rounded-md border', expanded ? 'border-line bg-raised/40' : 'border-transparent')} data-testid={`threat-${t.id}`}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : t.id)}
                  className="group flex h-7 min-w-0 items-center gap-1.5 rounded-sm px-1 text-left text-[12.5px] hover:bg-hover"
                  title={t.title}
                >
                  <ChevronRight size={12} className={cn('shrink-0 text-fg-subtle transition-transform duration-150', expanded && 'rotate-90')} />
                  <span className="h-2 w-2 shrink-0 rounded-full border" style={t.severity ? { background: `var(--risk-${t.severity})`, borderColor: `var(--risk-${t.severity})` } : { borderColor: 'var(--fg-subtle)' }} title={t.severity ? `Severidad ${SEVERITY_LABEL[t.severity].toLowerCase()}` : 'Sin severidad'} />
                  <span className="shrink-0 font-mono text-[11.5px] text-fg-muted">{t.id}</span>
                  <span className="min-w-0 flex-1 truncate text-fg">{t.title}</span>
                  {isOpenThreat(t) ? <span className="shrink-0 text-[11px] font-medium text-danger">sin control</span> : t.controls?.length ? <span className="shrink-0 font-mono text-[10.5px] text-fg-subtle">{t.controls.join(' ')}</span> : null}
                </button>
                {expanded ? (
                  <div className="flex flex-col gap-2 px-2 pt-1 pb-2">
                    <div className="flex gap-1.5">
                      <Draft value={t.id} onCommit={(id) => id && !threats.some((x) => x.id === id) && (changeThreat(i, { id }), setOpen(id))} aria-label="ID de la amenaza" boxed className="w-[64px] shrink-0 font-mono text-[11.5px]" data-testid="threat-id" />
                      <Draft value={t.title} onCommit={(title) => title && changeThreat(i, { title })} aria-label="Título de la amenaza" boxed className="flex-1" data-testid="threat-title" />
                    </div>
                    <Segmented value={t.severity} allowEmpty onChange={(severity) => changeThreat(i, { severity })} options={RISKS.map((r) => ({ value: r, label: SEVERITY_LABEL[r], tone: `var(--risk-${r})` }))} />
                    <TagInput
                      values={t.controls ?? []}
                      onChange={(v) => changeThreat(i, { controls: v })}
                      suggest={suggestControls}
                      placeholder={t.controls?.length ? 'Otro control…' : 'Controles que la mitigan: C-02…'}
                      renderChip={(v) => <span className={cn('font-mono text-[11px]', !known.has(v) && 'text-warn')} title={known.get(v)?.[0]?.control.title ?? 'Ningún elemento ni relación declara este control'}>{v}</span>}
                    />
                    {missing.length ? <span className="text-[11.5px] leading-snug text-warn">{missing.join(', ')}: todavía no está declarado. Sumalo en "Controles" donde se aplica.</span> : null}
                    <button type="button" className="self-start rounded-sm px-1 text-[11.5px] text-fg-subtle hover:bg-hover hover:text-danger" onClick={() => setThreats(threats.filter((_, j) => j !== i))} data-testid="threat-remove">
                      Quitar amenaza
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
          <AddEntry placeholder={threats.length ? 'Otra amenaza…' : 'T-07 Movimiento lateral…'} label="Agregar amenaza" testId="threat-add" onAdd={addThreat} />
        </div>
      </Field>
      <Field label="Controles" hint="Lo que se aplica acá">
        <div className="flex flex-col gap-1" data-testid="controls">
          {controls.map((c, i) => (
            <div key={c.id} className="flex items-center gap-1" data-testid={`control-${c.id}`}>
              <ShieldCheck size={12} className="shrink-0 text-ok" />
              <span className="shrink-0 font-mono text-[11.5px] text-fg-muted">{c.id}</span>
              <Draft value={c.title} onCommit={(title) => title && setControls(controls.map((x, j) => (j === i ? { ...x, title } : x)))} aria-label={`Título de ${c.id}`} title={c.title} className="flex-1" />
              <button type="button" aria-label={`Quitar ${c.id}`} className="grid h-5 w-5 shrink-0 place-items-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg" onClick={() => setControls(controls.filter((_, j) => j !== i))} data-testid={`control-remove-${c.id}`}>
                <X size={12} />
              </button>
            </div>
          ))}
          <AddEntry placeholder={controls.length ? 'Otro control…' : 'C-02 Filtro por interfaz…'} label="Agregar control" testId="control-add" onAdd={addControl} />
        </div>
      </Field>
    </>
  );
}

/** Resumen de la sección cerrada: `Zona Restringida · 2 amenazas · 1 control`. */
export function securitySummary(entity: Secured & { zone?: string; refs?: readonly string[] }): string {
  const threats = entity.threats?.length ?? 0;
  const controls = entity.controls?.length ?? 0;
  return [
    entity.refs?.length ? entity.refs.join(', ') : '',
    entity.zone ? zoneLabel(entity.zone) : '',
    threats ? (threats === 1 ? '1 amenaza' : `${threats} amenazas`) : '',
    controls ? (controls === 1 ? '1 control' : `${controls} controles`) : '',
  ]
    .filter(Boolean)
    .join(' · ');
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

/** Identificadores escritos seguidos ("FW-0142, FW-0143"), sin repetir. */
export function RefsDraft({ refs, onChange, ...rest }: { refs: readonly string[]; onChange: (refs: string[]) => void } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange'>) {
  return (
    <Draft
      {...rest}
      boxed
      value={refs.join(', ')}
      onCommit={(text) =>
        onChange([
          ...new Set(
            text
              .split(/[\s,;]+/)
              .map((x) => x.trim().slice(0, 40))
              .filter(Boolean),
          ),
        ])
      }
    />
  );
}
