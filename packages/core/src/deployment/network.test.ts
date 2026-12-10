import { describe, expect, it } from 'vitest';
import { demoModel } from '../demo.ts';
import type { Model } from '../model/index.ts';
import { applyOp, type Op } from '../ops/index.ts';
import { validateModel } from '../rules/index.ts';
import { copyDeploymentOp } from './plan.ts';
import { interfaceDiagnostics, interfaceToward, ipInCidr, networkCandidates, networkGateway, networkHost, nextInterfaceName, parseCidr, parseIpv4, pluggedNetworks, routeToward } from './network.ts';

const run = (model: Model, op: Op): Model => applyOp(model, op).model;
const codes = (model: Model, id: string) => interfaceDiagnostics(model).filter((d) => d.entity?.id === id).map((d) => d.code);

describe('direcciones', () => {
  it('lee IPv4 y bloques CIDR', () => {
    expect(parseIpv4('10.50.10.5')).toBe(10 * 2 ** 24 + 50 * 2 ** 16 + 10 * 2 ** 8 + 5);
    expect(parseIpv4('10.50.10.5/24')).toBe(parseIpv4('10.50.10.5'));
    expect(parseIpv4('10.50.10.256')).toBeNull();
    expect(parseIpv4('banca.example.com')).toBeNull();
    expect(parseCidr('10.50.10.0/24')).toEqual({ base: parseIpv4('10.50.10.0'), bits: 24 });
    expect(parseCidr('10.50.10.7/24')!.base).toBe(parseIpv4('10.50.10.0'));
    expect(parseCidr('10.50.10.0')).toBeNull();
  });

  it('sabe si una IP cae en un bloque', () => {
    const block = parseCidr('10.50.10.0/23')!;
    expect(ipInCidr(parseIpv4('10.50.11.254')!, block)).toBe(true);
    expect(ipInCidr(parseIpv4('10.50.12.1')!, block)).toBe(false);
    expect(ipInCidr(parseIpv4('192.0.2.1')!, parseCidr('0.0.0.0/0')!)).toBe(true);
  });
});

describe('interfaces de red', () => {
  const model = demoModel();

  it('la demo no tiene avisos: cada IP está en su red y solo una interfaz sale', () => {
    expect(interfaceDiagnostics(model)).toEqual([]);
    expect(validateModel(model).filter((d) => d.severity !== 'info')).toEqual([]);
  });

  it('avisa una IP o una puerta de enlace fuera de su red', () => {
    const next = run(model, {
      type: 'element.update',
      id: 'sonda-monitoreo',
      patch: { interfaces: [{ name: 'eth0', network: 'vlan-gestion', address: '10.50.99.5', gateway: '10.50.20.1' }] },
    });
    expect(codes(next, 'sonda-monitoreo')).toEqual(['interface-address-outside', 'interface-gateway-outside']);
    expect(interfaceDiagnostics(next)[0]!.message).toContain('10.50.10.0/24');
  });

  it('avisa más de una puerta de enlace y nombres repetidos', () => {
    const next = run(model, {
      type: 'element.update',
      id: 'sonda-monitoreo',
      patch: {
        interfaces: [
          { name: 'eth0', network: 'vlan-gestion', address: '10.50.10.5', gateway: '10.50.10.1' },
          { name: 'eth0', network: 'vlan-cajeros', address: '10.50.20.5', gateway: '10.50.20.1' },
        ],
      },
    });
    expect(codes(next, 'sonda-monitoreo')).toEqual(['interface-duplicate-name', 'interface-multiple-gateways']);
  });

  it('una red que no existe, que no es un nodo o que es el propio equipo es un error', () => {
    const broken = (network: string) => run(model, { type: 'element.update', id: 'sonda-monitoreo', patch: { interfaces: [{ name: 'eth0', network }] } });
    const first = (network: string) => interfaceDiagnostics(broken(network))[0]!;
    expect(first('no-existe')).toMatchObject({ severity: 'error', code: 'interface-missing-network' });
    expect(first('fw-perimetral')).toMatchObject({ severity: 'error', code: 'interface-invalid-network' });
    expect(first('sonda-monitoreo')).toMatchObject({ severity: 'error', code: 'interface-invalid-network' });
  });

  it('sigue la serie de nombres que ya hay', () => {
    expect(nextInterfaceName([])).toBe('eth0');
    expect(nextInterfaceName([{ name: 'eth0', network: 'a' }, { name: 'eth1', network: 'b' }])).toBe('eth2');
    expect(nextInterfaceName([{ name: 'port1', network: 'a' }])).toBe('port2');
    expect(nextInterfaceName([{ name: 'wan', network: 'a' }])).toBe('eth0');
  });

  it('ofrece como red los otros nodos, con las subredes primero', () => {
    const ids = networkCandidates(model, 'sonda-monitoreo').map((n) => n.id);
    expect(ids).not.toContain('sonda-monitoreo');
    expect(ids).toEqual(expect.arrayContaining(['vlan-gestion', 'vlan-cajeros', 'vlan-sucursales']));
    const types = networkCandidates(model, 'sonda-monitoreo').map((n) => n.node.type);
    expect(types.lastIndexOf('subnet')).toBeLessThan(types.findIndex((t) => t !== 'subnet' && t !== 'network'));
    // Lo que está dentro de un equipo no es una red a la que conectarlo.
    expect(networkCandidates(model, 'dc-central').map((n) => n.id)).not.toContain('vlan-gestion');
  });
});

describe('por qué interfaz pasa una relación', () => {
  const model = demoModel();

  it('la de la red que comparte con el otro extremo', () => {
    expect(interfaceToward(model, 'sonda-monitoreo', 'consola-monitoreo')).toBe(0);
    expect(interfaceToward(model, 'sonda-monitoreo', 'cajeros')).toBe(1);
    expect(interfaceToward(model, 'sonda-monitoreo', 'enlace-sucursales')).toBe(2);
  });

  it('desde afuera, la única que tiene puerta de enlace', () => {
    expect(interfaceToward(model, 'sonda-monitoreo', 'equipo-redes')).toBe(0);
    // El datacenter los contiene a los dos: no cuenta como red compartida.
    expect(interfaceToward(model, 'sonda-monitoreo', 'core-bancario-prod')).toBe(0);
  });

  it('sin una sola respuesta, ninguna', () => {
    const none = run(model, { type: 'element.update', id: 'sonda-monitoreo', patch: { interfaces: [{ name: 'eth1', network: 'vlan-cajeros' }, { name: 'eth2', network: 'vlan-sucursales' }] } });
    expect(interfaceToward(none, 'sonda-monitoreo', 'equipo-redes')).toBeNull();
    expect(interfaceToward(model, 'fw-perimetral', 'equipo-redes')).toBeNull();
  });
});

describe('lo que corre dentro de un equipo sale por las interfaces del equipo', () => {
  const instance = (id: string, parent: string): Op => ({ type: 'element.add', element: { id, kind: 'instance', name: id, parent, environments: ['prod'], instance: { of: 'core-bancario' } } });
  const model = [instance('agente', 'sonda-monitoreo'), instance('otro-agente', 'sonda-monitoreo')].reduce(run, demoModel());

  it('el equipo de un elemento es él mismo o el más cercano de los que lo contienen', () => {
    expect(networkHost(model, 'sonda-monitoreo')).toBe('sonda-monitoreo');
    expect(networkHost(model, 'agente')).toBe('sonda-monitoreo');
    expect(networkHost(model, 'cajeros')).toBeNull();
  });

  it('va por la interfaz que el equipo tiene en la red del otro', () => {
    expect(routeToward(model, 'sonda-monitoreo', 'cajeros')).toEqual({ host: 'sonda-monitoreo', index: 1 });
    expect(routeToward(model, 'agente', 'cajeros')).toEqual({ host: 'sonda-monitoreo', index: 1 });
    expect(routeToward(model, 'agente', 'enlace-sucursales')).toEqual({ host: 'sonda-monitoreo', index: 2 });
    // Hacia afuera, por la que tiene puerta de enlace.
    expect(routeToward(model, 'agente', 'equipo-redes')).toEqual({ host: 'sonda-monitoreo', index: 0 });
    // El que no corre en un equipo con interfaces no tiene por dónde.
    expect(routeToward(model, 'cajeros', 'agente')).toBeNull();
  });

  it('dos equipos se hablan por la red que comparten, también lo que corre en ellos', () => {
    const colector: Op = { type: 'element.add', element: { id: 'colector', kind: 'node', name: 'Colector', parent: 'dc-central', node: { type: 'vm' }, interfaces: [{ name: 'eth0', network: 'vlan-gestion', gateway: '10.50.10.1' }, { name: 'eth1', network: 'vlan-sucursales' }] } };
    const two = [colector, instance('recolector', 'colector')].reduce(run, model);
    expect(routeToward(two, 'agente', 'recolector')).toBeNull(); // comparten dos redes: no hay una sola respuesta
    const one = run(two, { type: 'element.update', id: 'colector', patch: { interfaces: [{ name: 'eth1', network: 'vlan-sucursales' }] } });
    expect(routeToward(one, 'agente', 'recolector')).toEqual({ host: 'sonda-monitoreo', index: 2 });
    expect(routeToward(one, 'recolector', 'agente')).toEqual({ host: 'colector', index: 0 });
  });

  it('dentro del mismo equipo no se sale a la red', () => {
    expect(routeToward(model, 'agente', 'otro-agente')).toBeNull();
    expect(routeToward(model, 'agente', 'sonda-monitoreo')).toBeNull();
    expect(interfaceToward(model, 'sonda-monitoreo', 'agente')).toBeNull();
  });

  it('un equipo está en la red de cada interfaz y, si es una subred, en la red que la contiene', () => {
    expect([...pluggedNetworks(model, 'sonda-monitoreo')]).toEqual(['vlan-gestion', 'vlan-cajeros', 'vlan-sucursales']);
    const vm = run(model, { type: 'element.add', element: { id: 'vm-nube', kind: 'node', name: 'VM', parent: 'aws-prod', environments: ['prod'], node: { type: 'vm' }, interfaces: [{ name: 'eth0', network: 'subnet-privada-prod' }] } });
    // La subred está en la VPC; la cuenta de la nube que las contiene ya no es una red.
    expect([...pluggedNetworks(vm, 'vm-nube')]).toEqual(['subnet-privada-prod', 'vpc-prod']);
  });
});

describe('las interfaces siguen a sus redes', () => {
  it('eliminar una red quita las interfaces que estaban en ella, y deshacer las devuelve', () => {
    const model = demoModel();
    const removed = applyOp(model, { type: 'element.remove', id: 'vlan-cajeros' });
    expect(removed.model.elements['sonda-monitoreo']).toMatchObject({ interfaces: [{ name: 'eth0' }, { name: 'eth2' }] });
    expect(validateModel(removed.model).filter((d) => d.severity === 'error')).toEqual([]);
    const restored = run(removed.model, removed.inverse);
    expect(restored.elements['sonda-monitoreo']).toEqual(model.elements['sonda-monitoreo']);
  });

  it('copiar un despliegue a otro ambiente apunta las interfaces a la copia de la red, sin IP', () => {
    let model = demoModel();
    // La sonda y dos de sus redes pasan a ser de producción; la tercera queda compartida.
    for (const id of ['sonda-monitoreo', 'vlan-gestion', 'vlan-cajeros', 'fw-perimetral', 'consola-monitoreo', 'cajeros']) {
      model = run(model, { type: 'element.update', id, patch: { environments: ['prod'] } });
    }
    const copy = copyDeploymentOp(model, 'datacenter-red-prod', 'qa')!;
    const next = run(model, copy.op);
    const sonda = Object.values(next.elements).find((e) => e.kind === 'node' && e.name.startsWith('Sonda') && e.environments?.includes('qa'));
    expect(sonda).toBeDefined();
    const interfaces = (sonda as Extract<typeof sonda, { kind: 'node' }>)!.interfaces!;
    expect(interfaces.map((i) => i.name)).toEqual(['eth0', 'eth1', 'eth2']);
    expect(interfaces.every((i) => !i.address && !i.gateway)).toBe(true);
    expect(next.elements[interfaces[0]!.network]).toMatchObject({ kind: 'node', environments: ['qa'] });
    expect(interfaces[0]!.network).not.toBe('vlan-gestion');
    expect(interfaces[2]!.network).toBe('vlan-sucursales');
    expect(validateModel(next).filter((d) => d.severity === 'error')).toEqual([]);
  });
});

describe('datos de red de una subred', () => {
  const model = demoModel();

  it('la demo lleva VLAN y puerta de enlace en sus redes', () => {
    expect(model.elements['vlan-gestion']).toMatchObject({ node: { type: 'subnet', vlan: 110, gateway: '10.50.10.1' }, addresses: ['10.50.10.0/24'] });
    expect(networkGateway(model.elements['vlan-cajeros'])).toBe('10.50.20.1');
    expect(networkGateway(model.elements['fw-perimetral'])).toBeUndefined();
    expect(interfaceDiagnostics(model)).toEqual([]);
  });

  it('avisa una puerta de enlace que no es de la red', () => {
    const bad = run(model, { type: 'element.update', id: 'vlan-cajeros', patch: { node: { type: 'subnet', vlan: 120, gateway: '10.50.99.1' } } });
    const found = interfaceDiagnostics(bad).filter((d) => d.entity?.id === 'vlan-cajeros');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', code: 'network-gateway-outside' });
    expect(found[0]!.message).toContain('10.50.99.1');
    expect(found[0]!.message).toContain('10.50.20.0/24');
    // Sin CIDR o con un nombre en vez de una IP no hay con qué comparar.
    const named = run(model, { type: 'element.update', id: 'vlan-cajeros', patch: { node: { type: 'subnet', gateway: 'gw.cajeros.example.com' } } });
    expect(interfaceDiagnostics(named)).toEqual([]);
    const noCidr = run(model, { type: 'element.update', id: 'dc-central', patch: { node: { type: 'datacenter', gateway: '192.0.2.1' } } });
    expect(interfaceDiagnostics(noCidr)).toEqual([]);
  });

  it('la VLAN es un número de 1 a 4094', () => {
    for (const vlan of [0, 4095, 110.5]) {
      expect(() => applyOp(model, { type: 'element.update', id: 'vlan-cajeros', patch: { node: { type: 'subnet', vlan } } })).toThrow();
    }
    expect(run(model, { type: 'element.update', id: 'vlan-cajeros', patch: { node: { type: 'subnet', vlan: 4094 } } }).elements['vlan-cajeros']).toMatchObject({ node: { vlan: 4094 } });
  });
});
