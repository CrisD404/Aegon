import type { Policy } from '@aegon/core';

/**
 * Muestra de cómo se dibuja un flujo según su política, para las leyendas: opcional (fino y
 * punteado), deshabilitado (gris), condicional (normal, con su condición en cursiva) y denegado
 * (rojo, cortado, termina en ⊘ en vez de punta). `network`: con el color de los tramos de red.
 */
export function PolicyLine({ policy, network }: { policy: Policy; network?: boolean }) {
  const denied = policy === 'denied';
  return (
    <svg className="policy-line" data-policy={policy} data-network={network || undefined} width="40" height="12" viewBox="0 0 40 12" aria-hidden>
      <line x1="2" y1="6" x2={denied ? 27 : 32} y2="6" />
      {denied ? (
        <>
          <circle cx="33" cy="6" r="4.5" />
          <path d="M29.9 9.1 L36.1 2.9" />
        </>
      ) : (
        <path d="M31 2.5 L38 6 L31 9.5 z" />
      )}
      {policy === 'conditional' ? (
        <text x="16" y="4" textAnchor="middle">
          si…
        </text>
      ) : null}
    </svg>
  );
}
