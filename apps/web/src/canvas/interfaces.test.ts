import { describe, expect, it } from 'vitest';
import { applyOp, sizeOf, type Model, type Op, type View } from '@aegon/core';
import { demoModel } from '../lib/demo.ts';
import { deriveEdges } from './derive.ts';
import type { Rect } from './edges/geometry.ts';
import { deploymentCaption, frameTitleRect } from './frames.ts';
import { legendFor } from '../export/legend.ts';
import { PORT_H, edgePort, hasPorts, layoutPorts, portPending, portText } from './interfaces.ts';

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
    // La puerta de enlace que ya muestra su red no se repite; otra distinta, sí.
    expect(portText({ name: 'eth0', network: 'vlan-gestion', address: '10.50.10.5', gateway: '10.50.10.1' }, undefined, '10.50.10.1')).toBe('eth0 · 10.50.10.5 → gw');
    expect(portText({ name: 'eth0', network: 'vlan-gestion', address: '10.50.10.5', gateway: '10.50.10.254' }, undefined, '10.50.10.1')).toBe('eth0 · 10.50.10.5 → gw 10.50.10.254');
    // Lo que falta definir va en el puerto, recortado.
    expect(portText({ name: 'eth2', network: 'vlan-sucursales', pending: ['IP por asignar'] })).toBe('eth2 · IP por asignar');
    expect(portPending({ name: 'eth2', network: 'vlan-sucursales', pending: ['Confirmar con Redes la IP definitiva del equipo', 'Otro'] })).toBe('Confirmar con Redes la IP…');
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
    expect(data('equipo-redes--fw-perimetral').toPort).toBeUndefined();
    // El lienzo de producción no tiene interfaces: ninguna flecha cambia.
    const prod = deriveEdges(model, model.views['home-banking-despliegue-prod']!, none, none, none);
    expect(prod.some((e) => e.data!.fromPort || e.data!.toPort)).toBe(false);
  });

  // Una instancia que corre dentro de la sonda, con sus propias relaciones.
  const instance = (id: string): Op[] => [
    { type: 'element.add', element: { id, kind: 'instance', name: id, parent: 'sonda-monitoreo', environments: ['prod'], instance: { of: 'core-bancario' } } },
    { type: 'view.place', view: VIEW, nodes: { [id]: { x: 380, y: 412 } } },
  ];
  const connect = (from: string, to: string): Op => ({ type: 'relation.add', relation: { id: `${from}--${to}`, from, to } });

  it('lo que corre dentro de un equipo sale por los puertos del equipo', () => {
    const inside = [...instance('agente'), connect('agente', 'cajeros'), connect('fw-perimetral', 'agente')].reduce(run, model);
    const placed = inside.views[VIEW]!;
    expect(edgePort(inside, placed, 'agente', 'cajeros')).toBe('sonda-monitoreo#1');
    expect(edgePort(inside, placed, 'agente', 'fw-perimetral')).toBe('sonda-monitoreo#0');
    // Con el propio equipo, o con otra cosa que corre en él, no se sale a la red.
    expect(edgePort(inside, placed, 'agente', 'sonda-monitoreo')).toBeUndefined();
    const edges = deriveEdges(inside, placed, none, none, none);
    const data = (id: string) => edges.find((e) => e.id === id)!.data!;
    expect(data('agente--cajeros')).toMatchObject({ fromPort: 'sonda-monitoreo#1' });
    expect(data('fw-perimetral--agente')).toMatchObject({ toPort: 'sonda-monitoreo#0' });
    // Si el equipo no está en el lienzo no hay puerto: la flecha sale de la instancia.
    const { 'sonda-monitoreo': _host, ...rest } = placed.nodes;
    expect(edgePort(inside, { ...placed, nodes: rest }, 'agente', 'cajeros')).toBeUndefined();
  });

  it('dos flechas por el mismo puerto hacia el mismo destino van en carriles, no una sobre otra', () => {
    // La sonda ya consulta a los cajeros; el agente también, por el mismo puerto.
    const inside = [...instance('agente'), connect('agente', 'cajeros'), connect('agente', 'enlace-sucursales')].reduce(run, model);
    const edges = deriveEdges(inside, inside.views[VIEW]!, none, none, none);
    const lane = (id: string) => edges.find((e) => e.id === id)!.data!.lane;
    expect([lane('agente--cajeros'), lane('sonda-monitoreo--cajeros')]).toEqual([-5, 5]);
    expect([lane('agente--enlace-sucursales'), lane('sonda-monitoreo--enlace-sucursales')]).toEqual([-5, 5]);
    // Las que no comparten sus dos puntas con otra van por el medio, como siempre.
    expect(edges.filter((e) => e.data!.lane !== undefined)).toHaveLength(4);
    expect(deriveEdges(model, view, none, none, none).some((e) => e.data!.lane !== undefined)).toBe(false);
  });
});

describe('datos de red y pendientes en el lienzo', () => {
  const model = demoModel();
  const view = model.views[VIEW]!;
  const ports = layoutPorts(model, view, rectsOf(model, view));
  const port = (key: string) => ports.find((p) => p.key === key)!;

  it('el puerto dice solo "gw" cuando sale por la puerta de enlace de su red, y lleva su pendiente', () => {
    expect(port('sonda-monitoreo#0')).toMatchObject({ gateway: 'gw' });
    expect(port('sonda-monitoreo#1').gateway).toBeUndefined();
    expect(port('sonda-monitoreo#2')).toMatchObject({ pending: 'IP por asignar' });
    // Con el pendiente, el puerto es más ancho que su texto: lleva el reloj.
    expect(port('sonda-monitoreo#2').rect.w).toBeGreaterThan(port('sonda-monitoreo#1').rect.w);
  });

  it('los tres cables siguen saliendo derechos', () => {
    for (const p of ports.filter((q) => q.cable)) expect(Math.abs(p.cable!.from.x - p.cable!.to.x)).toBeLessThan(1);
  });

  it('el marco de una red dice su VLAN y su puerta de enlace, y lo que le falta', () => {
    expect(deploymentCaption(model.elements['vlan-gestion'] as never)).toEqual({ caption: 'Subred · VLAN 110', ids: '10.50.10.0/24 · gw 10.50.10.1' });
    expect(deploymentCaption(model.elements['vlan-sucursales'] as never)).toEqual({ caption: 'Subred', ids: '10.50.30.0/24 · gw 10.50.30.1' });
    const frame = rectsOf(model, view).get('vlan-sucursales')!;
    const withPending = frameTitleRect(model.elements['vlan-sucursales']!, frame);
    const { pending: _pending, ...plain } = model.elements['vlan-sucursales']!;
    expect(withPending.h).toBe(frameTitleRect(plain as never, frame).h + 21);
  });

  it('la leyenda de la exportación explica la marca solo si el lienzo tiene algún pendiente', () => {
    expect(legendFor(model, view).pending).toBe(true);
    expect(legendFor(model, model.views.landscape!).pending).toBe(false);
  });
});

describe('trazabilidad en el lienzo', () => {
  const model = demoModel();
  const view = model.views[VIEW]!;

  it('la zona y el escudo ensanchan el título del marco, sin cambiar su alto', () => {
    const frame = rectsOf(model, view).get('vlan-cajeros')!;
    const el = model.elements['vlan-cajeros']!;
    const { zone: _zone, ...plain } = el as typeof el & { zone?: string };
    expect(frameTitleRect(el, frame).w).toBeGreaterThan(frameTitleRect(plain as never, frame).w + 40);
    const probe = model.elements['sonda-monitoreo']!;
    const { threats: _threats, controls: _controls, ...bare } = probe;
    const probeFrame = rectsOf(model, view).get('sonda-monitoreo')!;
    expect(frameTitleRect(probe, probeFrame).h).toBe(frameTitleRect(bare as never, probeFrame).h);
  });

  it('la leyenda explica lo que el lienzo muestra: identificadores, zonas y escudos', () => {
    expect(legendFor(model, view).security).toEqual({ shields: ['threats', 'controls'], refs: true, zones: true });
    expect(legendFor(model, model.views.landscape!).security).toEqual({ shields: [], refs: false, zones: false });
    const open = run(model, { type: 'element.update', id: 'cajeros', patch: { threats: [{ id: 'T-20', title: 'Acceso físico', severity: 'critical' }] } });
    expect(legendFor(open, open.views[VIEW]!).security.shields).toEqual(['threats', 'open', 'controls']);
  });

  it('los cables siguen derechos con los títulos más anchos', () => {
    const ports = layoutPorts(model, view, rectsOf(model, view));
    for (const p of ports.filter((q) => q.cable)) expect(Math.abs(p.cable!.from.x - p.cable!.to.x)).toBeLessThan(1);
  });
});
