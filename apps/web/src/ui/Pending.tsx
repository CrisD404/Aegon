import { useState } from 'react';
import { Clock, X } from 'lucide-react';
import { pendingText } from '@aegon/core';
import { cn } from './primitives.tsx';

/**
 * Datos pendientes: lo que todavía no está definido de un elemento, una interfaz o una relación.
 * En el lienzo es una marca ámbar con un reloj y el texto; en el inspector, una lista corta.
 */

/** Marca sobre el borde de un nodo: `◷ VLAN ID por confirmar +1`. Sin pendientes no dibuja nada. */
export function PendingMark({ items, id, className }: { items: readonly string[] | undefined; id?: string; className?: string }) {
  if (!items?.length) return null;
  return (
    <span className={cn('c4-pending', className)} title={`Pendiente de definir:\n${items.map((t) => `· ${t}`).join('\n')}`} data-testid={id ? `pending-${id}` : undefined}>
      <Clock size={10} strokeWidth={2.25} aria-hidden />
      <span>{pendingText(items)}</span>
    </span>
  );
}

/**
 * Pendientes en el inspector. Sin ninguno ocupa un renglón discreto ("Marcar un dato pendiente");
 * con alguno, la lista y dónde sumar otro. No pregunta nada más: el texto es el dato que falta.
 */
export function PendingField({ items, onChange, placeholder = 'VLAN ID por confirmar' }: { items: readonly string[]; onChange: (next: string[]) => void; placeholder?: string }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const commit = () => {
    const text = draft.trim();
    setDraft('');
    if (text && !items.includes(text)) onChange([...items, text]);
  };
  if (!items.length && !adding) {
    return (
      <button
        type="button"
        className="-my-1 flex h-7 items-center gap-1.5 self-start rounded-sm px-1.5 text-[12px] text-fg-subtle hover:bg-hover hover:text-fg"
        onClick={() => setAdding(true)}
        data-testid="pending-add"
      >
        <Clock size={12} />
        Marcar un dato pendiente
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-md border border-warn/30 bg-[color-mix(in_srgb,var(--warn)_7%,transparent)] px-2.5 py-2" data-testid="pending-field">
      <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-fg-subtle">
        <Clock size={12} className="text-warn" />
        Pendiente de definir
      </span>
      {items.map((text, i) => (
        <span key={i} className="group flex items-start gap-1 text-[12.5px] leading-snug text-fg" data-testid={`pending-item-${i}`}>
          <span className="min-w-0 flex-1 break-words">{text}</span>
          <button
            type="button"
            aria-label={`Quitar "${text}"`}
            title="Ya está definido: quitar"
            className="grid h-5 w-5 shrink-0 place-items-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            data-testid={`pending-remove-${i}`}
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            e.stopPropagation();
            setDraft('');
            setAdding(false);
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={() => {
          commit();
          setAdding(false);
        }}
        autoFocus={adding && !items.length}
        placeholder={items.length ? 'Otro dato que falta…' : placeholder}
        aria-label="Dato pendiente"
        className="h-7 rounded-sm border border-transparent bg-transparent px-1 text-[12.5px] text-fg outline-none placeholder:text-fg-subtle hover:border-line focus:border-accent focus:bg-raised"
        data-testid="pending-input"
      />
    </div>
  );
}
