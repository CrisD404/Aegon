import { describe, expect, it } from 'vitest';
import { applyOp, sizeOf, type Model, type Op, type View } from '@aegon/core';
import { demoModel } from '../lib/demo.ts';
import { deriveEdges } from './derive.ts';
import type { Rect } from './edges/geometry.ts';
import { frameTitleRect } from './frames.ts';
import { PORT_H, edgePort, hasPorts, layoutPorts, portText } from './interfaces.ts';

const VIEW = 'datacenter-red-prod';
const none = new Set<string>();
const run = (model: Model, op: Op): Model => applyOp(model, op).model;

function rectsOf(model: Model, view: View): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  for (const [id, layout] of Object.entries(view.nodes)) rects.set(id, { x: layout.x, y: layout.y, ...sizeOf(model.elements[id]!, layout) });
  return rects;
}

describe('puertos de red en el lienzo', () => {
  const model = demoModel();
  const view = model.views[VIEW]!;
  const rects = rectsOf(model, view);
  const ports = layoutPorts(model, view, rects);
  const port = (key: string) => ports.find((p) => p.key === key)!;

  it('solo hay puertos donde hay interfaces', () => {
    expect(hasPorts(model, view)).toBe(true);
    expect(hasPorts(model, model.views['home-banking-despliegue-prod']!)).toBe(false);
    expect(ports.map((p) => p.key)).toEqual(['sonda-monitoreo#0', 'sonda-monitoreo#1', 'sonda-monitoreo#2']);
  });

  it('cada interfaz se enchufa al borde del marco de su red, del lado del equipo', () => {
    const gestion = rects.get('vlan-gestion')!;
    const eth0 = port('sonda-monitoreo#0');
    // La sonda está debajo de la VLAN de gestión: el puerto va sobre el borde de abajo.
    expect(eth0).toMatchObject({ onNetwork: true, side: 'bottom' });
    expect(eth0.rect.y + PORT_H / 2).toBe(gestion.y + gestion.h);
    // Y sobre las otras dos, que están más abajo, por el borde de arriba.
    expect(port('sonda-monitoreo#1')).toMatchObject({ onNetwork: true, side: 'top' });
    expect(port('sonda-monitoreo#2')).toMatchObject({ onNetwork: true, side: 'top' });
  });

  it('por arriba, el puerto no tapa el título del marco', () => {
    const frame = rects.get('vlan-sucursales')!;
    const title = frameTitleRect(model.elements['vlan-sucursales']!, frame);
    expect(port('sonda-monitoreo#2').rect.x).toBeGreaterThanOrEqual(title.x + title.w);
  });

  it('el cable va del borde del equipo al puerto', () => {
    const sonda = rects.get('sonda-monitoreo')!;
    const { from, to } = port('sonda-monitoreo#0').cable!;
    expect(from.y).toBeCloseTo(sonda.y);
    expect(to.y).toBe(port('sonda-monitoreo#0').rect.y + PORT_H);
  });

  it('dice el nombre, la IP y por dónde sale', () => {
    expect(portText({ name: 'eth0', network: 'vlan-gestion', address: '10.50.10.5', gateway: '10.50.10.1' })).toBe('eth0 · 10.50.10.5 → gw 10.50.10.1');
    expect(portText({ name: 'eth2', network: 'vlan-sucursales' })).toBe('eth2');
    expect(portText({ name: 'eth1', network: 'vlan-cajeros', address: '10.50.20.5' }, 'VLAN de cajeros')).toBe('eth1 · 10.50.20.5 · VLAN de cajeros');
  });

  it('si el equipo vive en la red o la red no está en el lienzo, el puerto va sobre el equipo', () => {
    // El firewall está dentro de la VLAN de gestión y tiene otra pata en la de cajeros, que se saca del lienzo.
    let next = run(model, {
      type: 'element.update',
      id: 'fw-perimetral',
      patch: { interfaces: [{ name: 'port1', network: 'vlan-gestion', address: '10.50.10.1' }, { name: 'port2', network: 'vlan-cajeros', address: '10.50.20.1' }] },
    });
    next = run(next, { type: 'view.unplace', view: VIEW, ids: ['vlan-cajeros', 'cajeros'] });
    const v = next.views[VIEW]!;
    const r = rectsOf(next, v);
    const own = layoutPorts(next, v, r).filter((p) => p.owner === 'fw-perimetral');
    expect(own.map((p) => p.onNetwork)).toEqual([false, false]);
    expect(own[1]!.networkName).toBe('VLAN de cajeros');
    const fw = r.get('fw-perimetral')!;
    // El primero va sobre el borde de abajo; el que no entra al lado, en otra fila, debajo.
    expect(own[0]!.rect.y + PORT_H / 2).toBe(fw.y + fw.h);
    expect(own[1]!.rect.y).toBeGreaterThanOrEqual(own[0]!.rect.y + PORT_H);
    for (const p of own) expect(p.rect.x + p.rect.w / 2).toBeCloseTo(fw.x + fw.w / 2);
    expect(own[0]!.cable).toBeUndefined();
  });

  it('dos puertos sobre el mismo lado de un marco no se pisan', () => {
    const next = run(model, {
      type: 'element.update',
      id: 'sonda-monitoreo',
      patch: { interfaces: [{ name: 'eth0', network: 'vlan-gestion', address: '10.50.10.5' }, { name: 'eth1', network: 'vlan-gestion', address: '10.50.10.6' }] },
    });
    const [a, b] = layoutPorts(next, next.views[VIEW]!, rects);
    expect(a!.side).toBe(b!.side);
    expect(Math.abs(a!.rect.x - b!.rect.x)).toBeGreaterThanOrEqual(Math.min(a!.rect.w, b!.rect.w));
  });
});

describe('flechas que terminan en un puerto', () => {
  const model = demoModel();
  const view = model.views[VIEW]!;

  it('la flecha pasa por la interfaz de la red que comparte con el otro extremo', () => {
    expect(edgePort(model, view, 'sonda-monitoreo', 'cajeros')).toBe('sonda-monitoreo#1');
    expect(edgePort(model, view, 'sonda-monitoreo', 'fw-perimetral')).toBe('sonda-monitoreo#0');
    expect(edgePort(model, view, 'cajeros', 'sonda-monitoreo')).toBeUndefined();
    // Con la propia red no pasa por el puerto.
    expect(edgePort(model, view, 'sonda-monitoreo', 'vlan-cajeros')).toBeUndefined();
  });

  it('las relaciones del lienzo llevan el puerto de cada punta', () => {
    const edges = deriveEdges(model, view, none, none, none);
    const data = (id: string) => edges.find((e) => e.id === id)!.data!;
    expect(data('sonda-monitoreo--cajeros')).toMatchObject({ fromPort: 'sonda-monitoreo#1' });
    expect(data('sonda-monitoreo--cajeros').toPort).toBeUndefined();
    expect(data('fw-perimetral--sonda-monitoreo')).toMatchObject({ toPort: 'sonda-monitoreo#0' });
    expect(data('operador--fw-perimetral').toPort).toBeUndefined();
    // El lienzo de producción no tiene interfaces: ninguna flecha cambia.
    const prod = deriveEdges(model, model.views['home-banking-despliegue-prod']!, none, none, none);
    expect(prod.some((e) => e.data!.fromPort || e.data!.toPort)).toBe(false);
  });
});
