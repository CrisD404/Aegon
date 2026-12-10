import { NODE_TYPE_LABEL, findTechnology, pendingText, shieldOf, zoneLabel, type Element, type ElementOf } from '@aegon/core';
import type { Rect } from './edges/geometry.ts';

/**
 * Títulos de los marcos del lienzo (nodos de despliegue, grupos y elementos abiertos): qué dicen y
 * cuánto ocupan. El resto del marco es fondo; el título es lo que no se puede tapar.
 */

/** Detalle del rótulo de un grupo: región · cuenta · CIDR. */
export function groupDetail(el: ElementOf<'group'>): string {
  return [el.group.region, el.group.account, el.group.cidr].filter(Boolean).join(' · ');
}

/**
 * Líneas bajo el nombre de un nodo de despliegue: tipo · VLAN · tecnología · tamaño · región, e
 * identificadores (recurso, direcciones, puerta de enlace, cuenta).
 */
export function deploymentCaption(el: ElementOf<'node'>): { caption: string; ids: string } {
  const technology = (el.technology ?? []).map((t) => findTechnology(t)?.name ?? t);
  return {
    caption: [NODE_TYPE_LABEL[el.node.type], el.node.vlan ? `VLAN ${el.node.vlan}` : undefined, ...technology, el.node.size, el.node.region]
      .filter(Boolean)
      .join(' · '),
    ids: [el.resource, ...(el.addresses ?? []), el.node.gateway ? `gw ${el.node.gateway}` : undefined, el.node.account].filter(Boolean).join(' · '),
  };
}

/** Subtítulo del marco del elemento abierto. */
export function boundaryCaption(el: Element): string {
  return el.kind === 'system' ? 'Sistema · contenedores' : 'Contenedor · componentes';
}

/** Subtítulo de un elemento abierto en el lugar: qué es y cuánto contiene. */
export function openCaption(el: Element, count: number): string {
  const kind = el.kind === 'system' ? (el.scope === 'external' ? 'Sistema externo' : 'Sistema') : 'Contenedor';
  if (!count) return `${kind} · vacío`;
  const noun = el.kind === 'system' ? (count === 1 ? 'contenedor' : 'contenedores') : count === 1 ? 'componente' : 'componentes';
  return `${kind} · ${count} ${noun}`;
}

// Títulos de los marcos según canvas.css (`.c4-deploy__head`, `.c4-group__label`,
// `.c4-boundary__label`): ancho medio por carácter de cada tipografía, sin el costo.
const DEPLOY_NAME_CHAR_W = 7.3; // Inter 12,5 px, 650
const DEPLOY_CAPTION_CHAR_W = 6.1; // Inter 11 px
const DEPLOY_IDS_CHAR_W = 6.3; // mono 10,5 px
const DEPLOY_COUNT_CHAR_W = 6.6; // Inter 11 px, 600
const DEPLOY_DESC_CHAR_W = 5.9; // Inter 11 px
/** La descripción de un nodo va bajo su leyenda: hasta dos renglones de este ancho. */
export const DEPLOY_DESC_MAX_W = 340;
const DEPLOY_DESC_LINE_H = 14;
/** Marca de pendiente bajo el título: reloj y relleno (22) más el texto, Inter 10,5 px 600. */
const PENDING_CHAR_W = 6.1;
const PENDING_PAD_W = 26;
export const PENDING_MAX_W = 240;
const PENDING_H = 21;
/** Zona de confianza en el título (`.c4-zone`): Inter 10 px 600 en mayúsculas, relleno 6 + 6, 6 de separación y 6 de aire. */
const ZONE_CHAR_W = 6.7;
const zoneWidth = (zone: string | undefined) => (zone?.trim() ? 6 + 12 + zoneLabel(zone).length * ZONE_CHAR_W + 6 : 0);
/** Escudo en el título (`.c4-shield`): ícono de 10, relleno y número, más 6 de separación. */
const shieldWidth = (el: Element) => {
  const mark = shieldOf(el);
  return mark ? 6 + 22 + String(mark.threats || mark.controls).length * 6.2 : 0;
};
const GROUP_NAME_CHAR_W = 7; // Inter 12 px, 600
const GROUP_DETAIL_CHAR_W = 6.8; // Inter 12 px, 500
const BOUNDARY_NAME_CHAR_W = 7.6; // Inter 13 px, 650
const BOUNDARY_CAPTION_CHAR_W = 6.4; // Inter 11,5 px, 500
/** Aire bajo el título. */
const TITLE_AIR = 4;

/**
 * Franja del título de un marco (nodo de despliegue, grupo o el elemento abierto en L2/L3): desde
 * la esquina superior izquierda, tan ancha como el texto y tan alta como el nombre y sus
 * subtítulos. El resto del marco es fondo, pero una etiqueta encima del título lo taparía.
 */
export function frameTitleRect(el: Element, frame: Rect): Rect {
  let w: number;
  let h: number;
  if (el.kind === 'node') {
    // Arriba 10 e izquierda 12; ícono de 26 + 8; nombre (16) y, separadas por 1, leyenda e
    // identificadores (14 cada una).
    const { caption, ids } = deploymentCaption(el);
    const count =
      el.node.instances && el.node.instances > 1
        ? 6 + `×${el.node.instances}`.length * DEPLOY_COUNT_CHAR_W
        : 0;
    // La descripción entra en el ancho que deja el marco, hasta el máximo; lo que no, se corta.
    const desc = el.description?.trim() ?? '';
    const room = Math.max(60, Math.min(DEPLOY_DESC_MAX_W, frame.w - 24 - 26 - 8));
    const descW = Math.min(desc.length * DEPLOY_DESC_CHAR_W, room);
    const descLines = desc ? Math.min(2, Math.ceil((desc.length * DEPLOY_DESC_CHAR_W) / room)) : 0;
    const todo = pendingText(el.pending);
    const text = Math.max(
      el.name.length * DEPLOY_NAME_CHAR_W + count + zoneWidth(el.zone) + shieldWidth(el),
      caption.length * DEPLOY_CAPTION_CHAR_W,
      ids.length * DEPLOY_IDS_CHAR_W,
      descW,
      todo ? Math.min(PENDING_MAX_W, PENDING_PAD_W + todo.length * PENDING_CHAR_W) : 0,
    );
    w = Math.min(12 + 26 + 8 + text, frame.w - 12);
    h = 10 + Math.max(26, 16 + 15 + (ids ? 15 : 0) + (descLines ? 2 + descLines * DEPLOY_DESC_LINE_H : 0) + (todo ? PENDING_H : 0));
  } else if (el.kind === 'group') {
    // Arriba 10 e izquierda 12; píldora con relleno 6/8, ícono de 14 y separaciones de 6.
    const detail = groupDetail(el);
    const text =
      el.name.length * GROUP_NAME_CHAR_W + (detail ? 6 + detail.length * GROUP_DETAIL_CHAR_W : 0) + zoneWidth(el.zone);
    w = Math.min(12 + 6 + 14 + 6 + text + 8, frame.w - 12);
    h = 10 + 21;
  } else {
    // Arriba 14 e izquierda 18; ícono de 15 y separaciones de 8 (un marco abierto en el lugar suma
    // el botón de cerrar, de 22).
    const text =
      el.name.length * BOUNDARY_NAME_CHAR_W +
      8 +
      boundaryCaption(el).length * BOUNDARY_CAPTION_CHAR_W;
    w = Math.min(18 + 22 + 15 + 8 + text, frame.w);
    h = 14 + 22;
  }
  return { x: frame.x, y: frame.y, w: Math.ceil(w), h: h + TITLE_AIR };
}
