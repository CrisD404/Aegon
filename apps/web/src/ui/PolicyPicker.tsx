import { DropdownMenu } from 'radix-ui';
import { Ban, Check, ChevronDown, CircleDashed, Filter, PowerOff, type LucideIcon } from 'lucide-react';
import { POLICIES, POLICY_HINT, POLICY_LABEL, type Policy } from '@aegon/core';

const ICON: Readonly<Record<Policy, LucideIcon>> = { allowed: Check, optional: CircleDashed, disabled: PowerOff, conditional: Filter, denied: Ban };

export function PolicyIcon({ policy, size = 12 }: { policy: Policy; size?: number }) {
  const Icon = ICON[policy];
  return <Icon size={size} strokeWidth={2.25} aria-hidden />;
}

/**
 * Política de un flujo, a la vista y a un click: una pastilla que dice si el tráfico está permitido,
 * es opcional, está deshabilitado, depende de una condición o tiene que estar bloqueado.
 *
 * `compact` es la de un protocolo dentro de su relación: solo el ícono, y sin elegir nada sigue la
 * política de la relación (`inherited`).
 */
export function PolicyPicker({
  policy,
  inherited,
  compact,
  onChange,
  testId = 'policy-picker',
}: {
  /** La declarada; sin valor, permitido o (en un protocolo) la de la relación. */
  policy: Policy | undefined;
  /** Solo en un protocolo: la política de su relación, la que vale si no declara la suya. */
  inherited?: Policy;
  compact?: boolean;
  onChange: (policy: Policy | null) => void;
  testId?: string;
}) {
  const shown = policy ?? inherited ?? 'allowed';
  const own = policy !== undefined && policy !== inherited;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {compact ? (
          <button
            type="button"
            className="policy-dot"
            data-policy={shown}
            data-own={own || undefined}
            aria-label={`Política: ${POLICY_LABEL[shown]}`}
            title={`${POLICY_LABEL[shown]}${own ? '' : inherited ? ' (como la relación)' : ''}: ${POLICY_HINT[shown].toLowerCase()}`}
            data-testid={testId}
          >
            <PolicyIcon policy={shown} />
          </button>
        ) : (
          <button type="button" className="status-chip self-start" data-policy={shown} title="Política: si este tráfico está abierto o no" data-testid={testId}>
            <PolicyIcon policy={shown} size={11} />
            {POLICY_LABEL[shown]}
            <ChevronDown size={11} className="-mr-0.5 opacity-70" />
          </button>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu min-w-[270px]" align={compact ? 'end' : 'start'} sideOffset={6}>
          <div className="menu-label">{compact ? 'Política de este protocolo' : 'Política del flujo'}</div>
          {POLICIES.map((p) => (
            <DropdownMenu.Item key={p} className="menu-item" data-policy={p} onSelect={() => onChange(p === (inherited ?? 'allowed') ? null : p)} data-testid={`policy-option-${p}`}>
              <span className="policy-mark" data-policy={p}>
                <PolicyIcon policy={p} />
              </span>
              {POLICY_LABEL[p]}
              <span className="menu-hint">{POLICY_HINT[p]}</span>
              {shown === p ? <Check size={13} className="text-accent" /> : null}
            </DropdownMenu.Item>
          ))}
          {compact ? <div className="menu-note">Sin elegir nada, el protocolo sigue la política de la relación.</div> : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
