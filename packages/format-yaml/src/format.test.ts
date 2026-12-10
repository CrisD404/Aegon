import { describe, expect, it } from 'vitest';
import { applyOp, deepEqual, demoModel, diffModels } from '@aegon/core';
import { sampleModel } from '../../core/src/test-fixtures.ts';
import { parseWorkspace } from './parse.ts';
import { planWrite, serializeWorkspace } from './serialize.ts';

describe('serialize / parse', () => {
  it('roundtrip: parse(serialize(model)) == model', () => {
    const model = sampleModel();
    const files = serializeWorkspace(model);
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(diffModels(model, parsed)).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('el recorrido a mano de una flecha va y vuelve, en una línea', () => {
    const base = sampleModel();
    const { model } = applyOp(base, { type: 'view.edge', view: 'banking-containers', relation: 'web--api', style: { points: [{ x: 40, y: -60 }, { x: 300, y: -60 }] } });
    const files = serializeWorkspace(model);
    expect(files.get('views/banking-containers.yaml')).toContain('web--api: { points: [ { x: 40, y: -60 }, { x: 300, y: -60 } ] }');
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('los protocolos con sus puertos van y vuelven, uno por renglón', () => {
    const base = sampleModel();
    const { model } = applyOp(base, { type: 'relation.update', id: 'web--api', patch: { protocols: [{ id: 'dns', ports: [53] }, { id: 'ldap', ports: [389, 636] }, 'https'], ports: [8080] } });
    const files = serializeWorkspace(model);
    const yaml = files.get('model/relations/web--api.yaml')!;
    expect(yaml).toContain(['protocols:', '  - id: dns', '    ports: [ 53 ]', '  - id: ldap', '    ports: [ 389, 636 ]', '  - https', 'ports: [ 8080 ]'].join('\n'));
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('la vuelta de una relación bidireccional va y vuelve, después de la dirección', () => {
    const base = sampleModel();
    const { model } = applyOp(base, {
      type: 'relation.update',
      id: 'web--api',
      patch: { direction: 'bidirectional', protocols: [{ id: 'https', ports: [443] }], back: { protocols: [{ id: 'amqp', ports: [5672] }], label: 'Avisa cambios' } },
    });
    const files = serializeWorkspace(model);
    const yaml = files.get('model/relations/web--api.yaml')!;
    expect(yaml).toContain(['direction: bidirectional', 'back:', '  label: Avisa cambios', '  protocols:', '    - id: amqp', '      ports: [ 5672 ]'].join('\n'));
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('la etiqueta movida a mano va y vuelve', () => {
    const base = sampleModel();
    const { model } = applyOp(base, { type: 'view.edge', view: 'banking-containers', relation: 'web--api', style: { shape: 'straight', labelAt: 0.25, backLabelAt: 0.8 } });
    const files = serializeWorkspace(model);
    expect(files.get('views/banking-containers.yaml')).toContain('web--api: { shape: straight, labelAt: 0.25, backLabelAt: 0.8 }');
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('las puntas fijas de una flecha van y vuelven', () => {
    const base = sampleModel();
    const { model } = applyOp(base, { type: 'view.edge', view: 'banking-containers', relation: 'web--api', style: { from: { side: 'bottom' }, to: { side: 'left', at: 0.25 } } });
    const files = serializeWorkspace(model);
    expect(files.get('views/banking-containers.yaml')).toContain('web--api: { from: { side: bottom }, to: { side: left, at: 0.25 } }');
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('es determinista y estable (serializar dos veces da lo mismo)', () => {
    const model = sampleModel();
    const a = serializeWorkspace(model);
    const b = serializeWorkspace(parseWorkspace(a).model, { previous: a });
    expect([...b]).toEqual([...a]);
  });

  it('usa rutas por entidad, orden de claves fijo y estilo compacto', () => {
    const files = serializeWorkspace(sampleModel());
    expect([...files.keys()]).toEqual(expect.arrayContaining([
      'aegon.yaml', 'AGENTS.md', '.gitignore', 'model/elements/api.yaml', 'model/relations/web--api.yaml', 'views/landscape.yaml',
    ]));
    expect(files.get('model/elements/api.yaml')).toBe(
      'id: api\nkind: container\nname: API\nparent: banking\nrisk: high\ntechnology: [ java ]\n',
    );
    expect(files.get('views/banking-containers.yaml')).toContain('nodes:\n  api: { x: 320, y: 0 }\n');
    expect(files.get('model/elements/db.yaml')).toContain('store:\n  engine: postgresql\n  type: relational\n');
  });

  it('las interfaces de red van una por renglón, con las claves en orden', () => {
    const model = applyOp(demoModel(), {
      type: 'element.update',
      id: 'sonda-monitoreo',
      // Las claves llegan desordenadas: el archivo las escribe siempre igual.
      patch: { interfaces: [{ gateway: '10.50.10.1', address: '10.50.10.5', network: 'vlan-gestion', name: 'eth0' }, { network: 'vlan-cajeros', name: 'eth1' }] },
    }).model;
    const files = serializeWorkspace(model);
    expect(files.get('model/elements/sonda-monitoreo.yaml')).toContain(
      'interfaces:\n  - name: eth0\n    network: vlan-gestion\n    address: 10.50.10.5\n    gateway: 10.50.10.1\n  - name: eth1\n    network: vlan-cajeros\n',
    );
    expect(parseWorkspace(files).model.elements['sonda-monitoreo']).toEqual(model.elements['sonda-monitoreo']);
  });

  it('conserva comentarios en archivos sin cambios y la cabecera en los modificados', () => {
    const model = sampleModel();
    const files = serializeWorkspace(model);
    const edited = new Map(files);
    edited.set('model/elements/api.yaml', `# Owner: equipo pagos\n${files.get('model/elements/api.yaml')}`);
    edited.set('model/elements/web.yaml', `${files.get('model/elements/web.yaml')}# nota al pie\n`);

    const next = applyOp(parseWorkspace(edited).model, { type: 'element.update', id: 'api', patch: { name: 'API Core' } }).model;
    const out = serializeWorkspace(next, { previous: edited });
    expect(out.get('model/elements/web.yaml')).toBe(edited.get('model/elements/web.yaml'));
    expect(out.get('model/elements/api.yaml')).toMatch(/^# Owner: equipo pagos\nid: api\n/);
    expect(out.get('model/elements/api.yaml')).toContain('name: API Core');
  });

  it('planWrite escribe solo lo que cambió y nunca borra archivos ajenos', () => {
    const model = sampleModel();
    const previous = new Map(serializeWorkspace(model));
    previous.set('README.md', '# repo');
    const next = applyOp(model, { type: 'element.remove', id: 'db' }).model;
    const plan = planWrite(previous, serializeWorkspace(next, { previous }));
    expect(plan.deletes).toEqual(['model/elements/db.yaml', 'model/relations/accounts--db.yaml']);
    expect([...plan.writes.keys()]).toEqual(['views/banking-containers.yaml']);
  });

  it('reporta errores de sintaxis y esquema sin abortar la carga', () => {
    const files = new Map(serializeWorkspace(sampleModel()));
    files.set('model/elements/broken.yaml', 'id: broken\nkind: [oops');
    files.set('model/elements/bad.yaml', 'id: bad\nkind: spaceship\nname: X\n');
    const { model, diagnostics } = parseWorkspace(files);
    expect(model.elements.api).toBeDefined();
    expect(diagnostics.map((d) => [d.code, d.file])).toEqual(
      expect.arrayContaining([
        ['yaml-syntax', 'model/elements/broken.yaml'],
        ['schema', 'model/elements/bad.yaml'],
      ]),
    );
  });

  it('flujos y comentarios: un archivo cada uno y roundtrip exacto', () => {
    const model = demoModel();
    const files = serializeWorkspace(model);
    expect(files.has('flows/transferencia.yaml')).toBe(true);
    expect(files.has('comments/c-migrar-aurora.yaml')).toBe(true);
    expect(files.get('flows/transferencia.yaml')).toContain('- type: message\n    from: cliente\n    to: app-movil');
    const parsed = parseWorkspace(files);
    expect(parsed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(diffModels(model, parsed.model)).toEqual([]);
    // Borrar el último comentario borra su archivo.
    const next = applyOp(parsed.model, { type: 'comment.remove', id: 'c-pasarela' }).model;
    expect(planWrite(files, serializeWorkspace(next, { previous: files })).deletes).toEqual(['comments/c-pasarela.yaml']);
  });
});

describe('política de los flujos en el archivo', () => {
  it('va después de la dirección, y en cada protocolo después de sus puertos', () => {
    const { model } = applyOp(sampleModel(), {
      type: 'relation.update',
      id: 'web--api',
      patch: { policy: 'conditional', when: 'Solo en la ventana de cambios', protocols: [{ id: 'https', ports: [443] }, { when: 'Se habilita si hace falta', policy: 'disabled', ports: [514], id: 'syslog' }, { policy: 'denied', id: 'ssh' }] },
    });
    const files = serializeWorkspace(model);
    const yaml = files.get('model/relations/web--api.yaml')!;
    expect(yaml).toContain(
      ['protocols:', '  - id: https', '    ports: [ 443 ]', '  - id: syslog', '    ports: [ 514 ]', '    policy: disabled', '    when: Se habilita si hace falta', '  - id: ssh', '    policy: denied', 'policy: conditional', 'when: Solo en la ventana de cambios'].join('\n'),
    );
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('la demo va y vuelve con sus denegaciones', () => {
    const files = serializeWorkspace(demoModel());
    expect(files.get('model/relations/vlan-cajeros--vlan-sucursales.yaml')).toContain('direction: bidirectional\npolicy: denied\n');
    expect(deepEqual(parseWorkspace(files).model, demoModel())).toBe(true);
  });
});

describe('notas de un lienzo en el archivo', () => {
  it('van después de los estilos de flechas, con las claves en orden y el texto al final', () => {
    const { model } = applyOp(sampleModel(), { type: 'view.note', view: 'banking-containers', id: 'nota-1', note: { text: 'Sin salida a Internet', tone: 'warn', w: 260, y: 10, x: 240, element: 'api' } });
    const files = serializeWorkspace(model);
    const yaml = files.get('views/banking-containers.yaml')!;
    expect(yaml).toContain(['notes:', '  nota-1:', '    element: api', '    x: 240', '    y: 10', '    w: 260', '    tone: warn', '    text: Sin salida a Internet'].join('\n'));
    expect(yaml.indexOf('notes:')).toBeGreaterThan(yaml.indexOf('nodes:'));
    const { model: parsed, diagnostics } = parseWorkspace(files);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepEqual(parsed, model)).toBe(true);
  });

  it('un texto de varios renglones va y vuelve igual', () => {
    const text = '**Pendiente** de definir\n- VLAN\n- Gateway';
    const { model } = applyOp(sampleModel(), { type: 'view.note', view: 'landscape', id: 'nota-1', note: { x: 0, y: 600, text } });
    const parsed = parseWorkspace(serializeWorkspace(model)).model;
    expect(parsed.views.landscape!.notes).toEqual({ 'nota-1': { x: 0, y: 600, text } });
  });

  it('rechaza una nota sin texto o con un tono que no existe', () => {
    const files = new Map(serializeWorkspace(sampleModel()));
    files.set('views/landscape.yaml', `${files.get('views/landscape.yaml')}notes:\n  nota-1: { x: 0, y: 0, text: Hola, tone: rosa }\n`);
    expect(parseWorkspace(files).diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });
});

describe('datos de red y pendientes en el archivo', () => {
  it('la VLAN y la puerta de enlace van en `node`; los pendientes, después del estado', () => {
    const files = serializeWorkspace(demoModel());
    expect(files.get('model/elements/vlan-gestion.yaml')).toContain('node:\n  type: subnet\n  provider: onprem\n  vlan: 110\n  gateway: 10.50.10.1\n');
    const pending = files.get('model/elements/vlan-sucursales.yaml')!;
    expect(pending).toContain('pending: [ VLAN ID por confirmar ]');
    expect(pending.indexOf('pending:')).toBeLessThan(pending.indexOf('node:'));
    expect(files.get('model/elements/sonda-monitoreo.yaml')).toContain('  - name: eth2\n    network: vlan-sucursales\n    pending: [ IP por asignar ]');
    const rel = files.get('model/relations/sonda-monitoreo--enlace-sucursales.yaml')!;
    expect(rel).toContain('policy: optional\npending: [ Confirmar si se mide por ICMP ]');
    expect(deepEqual(parseWorkspace(files).model, demoModel())).toBe(true);
  });

  it('rechaza una VLAN fuera de rango y un pendiente vacío', () => {
    const files = new Map(serializeWorkspace(demoModel()));
    files.set('model/elements/vlan-gestion.yaml', files.get('model/elements/vlan-gestion.yaml')!.replace('vlan: 110', 'vlan: 5000'));
    expect(parseWorkspace(files).diagnostics.some((d) => d.severity === 'error' && d.file === 'model/elements/vlan-gestion.yaml')).toBe(true);
    const more = new Map(serializeWorkspace(demoModel()));
    more.set('model/elements/vlan-sucursales.yaml', more.get('model/elements/vlan-sucursales.yaml')!.replace('pending: [ VLAN ID por confirmar ]', 'pending: [ "" ]'));
    expect(parseWorkspace(more).diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });
});

describe('trazabilidad en el archivo', () => {
  it('refs va antes de la etiqueta; amenazas y controles, después de los pendientes; la zona, con el nodo', () => {
    const files = serializeWorkspace(demoModel());
    const rel = files.get('model/relations/equipo-redes--fw-perimetral.yaml')!;
    expect(rel).toContain('to: fw-perimetral\nrefs: [ F-01 ]\nlabel: Administra la sonda\n');
    expect(rel).toContain('protocols:\n  - id: https\n    ports: [ 8443 ]\n    refs: [ FW-0142 ]\n');
    expect(rel).toContain('threats:\n  - id: T-02\n    title: Administración sin un cambio aprobado\n    severity: medium\n    controls: [ C-05 ]\n');
    const probe = files.get('model/elements/sonda-monitoreo.yaml')!;
    expect(probe).toContain('threats:\n  - id: T-07\n    title: Movimiento lateral entre redes a través de la sonda\n    severity: high\n    controls: [ C-02, C-05 ]\ncontrols:\n  - id: C-02\n');
    expect(probe.indexOf('interfaces:')).toBeLessThan(probe.indexOf('threats:'));
    const net = files.get('model/elements/vlan-cajeros.yaml')!;
    expect(net).toContain('zone: Restringida\n');
    expect(net.indexOf('zone:')).toBeLessThan(net.indexOf('node:'));
    expect(deepEqual(parseWorkspace(files).model, demoModel())).toBe(true);
  });

  it('rechaza una amenaza sin título', () => {
    const files = new Map(serializeWorkspace(demoModel()));
    const path = 'model/elements/sonda-monitoreo.yaml';
    files.set(path, files.get(path)!.replace('    title: Movimiento lateral entre redes a través de la sonda\n', ''));
    expect(parseWorkspace(files).diagnostics.some((d) => d.severity === 'error' && d.file === path)).toBe(true);
  });
});
