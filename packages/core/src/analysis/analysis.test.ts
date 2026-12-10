import { describe, expect, it } from 'vitest';
import { applyOps, type Op } from '../ops/index.ts';
import { demoModel } from '../demo.ts';
import { sampleModel } from '../test-fixtures.ts';
import { analysisDiagnostics, analyzeModel, findPending } from './index.ts';
import { pendingText } from '../model/index.ts';
import { edgeLabelBlockSize, edgeLabelParts } from '../layout/elk.ts';

const withOps = (ops: Op[]) => applyOps(sampleModel(), ops).model;

describe('analyzeModel', () => {
  it('el demo no tiene errores, huérfanos ni ciclos', () => {
    const a = analyzeModel(demoModel());
    expect(a.summary).toMatchObject({ errors: 0, warnings: 0, orphans: 0, cycles: 0 });
    expect(a.hotspots[0]).toMatchObject({ id: 'core-bancario', risk: 'critical' });
  });

  it('huérfanos: sin relaciones propias ni de sus hijos (los grupos no cuentan)', () => {
    const a = analyzeModel(withOps([
      { type: 'element.add', element: { id: 'solo', kind: 'system', name: 'Solo' } },
      { type: 'element.add', element: { id: 'solo-api', kind: 'container', name: 'Solo API', parent: 'solo' } },
    ]));
    expect(a.orphans.map((o) => o.id)).toEqual(['solo', 'solo-api']);
    // banking no tiene relaciones propias pero sí sus containers.
    expect(a.orphans.map((o) => o.id)).not.toContain('banking');
  });

  it('ciclos entre niveles y bidireccionales explícitas', () => {
    const cycle = analyzeModel(withOps([{ type: 'relation.add', relation: { id: 'db--web', from: 'db', to: 'web' } }]));
    expect(cycle.cycles).toEqual([{ elements: ['api', 'db', 'web'], relations: ['accounts--db', 'db--web', 'web--api'] }]);

    const mutual = analyzeModel(withOps([{ type: 'relation.update', id: 'web--api', patch: { direction: 'bidirectional' } }]));
    expect(mutual.cycles).toEqual([]);

    // Containers de sistemas distintos que se llaman mutuamente: ciclo entre sistemas.
    const systems = analyzeModel(withOps([{ type: 'relation.add', relation: { id: 'core-gw--web', from: 'core-gw', to: 'web' } }]));
    expect(systems.cycles).toEqual([{ elements: ['banking', 'core'], relations: ['api--core-gw', 'core-gw--web'] }]);
  });

  it('violaciones de estilo C4', () => {
    const a = analyzeModel(withOps([
      { type: 'relation.add', relation: { id: 'web--banking', from: 'web', to: 'banking' } },
      { type: 'relation.add', relation: { id: 'customer--db', from: 'customer', to: 'db' } },
    ]));
    expect(a.violations.map((v) => v.code).sort()).toEqual(['actor-to-store', 'ancestor-relation']);
  });

  it('relaciones sin protocolo con sugerencias (salvo llamadas en proceso)', () => {
    const a = analyzeModel(withOps([
      { type: 'element.add', element: { id: 'ledger', kind: 'component', name: 'Ledger', parent: 'api' } },
      { type: 'relation.add', relation: { id: 'accounts--ledger', from: 'accounts', to: 'ledger' } },
    ]));
    expect(a.missingProtocols.map((m) => m.relation)).toEqual(['accounts--db', 'api--core-gw', 'customer--web']);
    expect(a.missingProtocols[0]!.suggestions[0]).toBe('jdbc');
  });

  it('hotspots: riesgo, deprecados en uso y mucha dependencia', () => {
    const a = analyzeModel(withOps([{ type: 'element.update', id: 'core', patch: { status: 'deprecated' } }]));
    const core = a.hotspots.find((h) => h.id === 'core')!;
    expect(core.reasons).toEqual(['se da de baja y todavía lo usan 1', '1 dependiente']);
    expect(core.dependents).toEqual(['api']);
    expect(analysisDiagnostics(a, sampleModel()).some((d) => d.code === 'risk-hotspot')).toBe(true);
  });
});

describe('política de los flujos en el análisis', () => {
  it('una denegación no cierra un ciclo ni pide protocolo', () => {
    const open = analyzeModel(withOps([{ type: 'relation.add', relation: { id: 'db--web', from: 'db', to: 'web' } }]));
    expect(open.cycles).toHaveLength(1);
    const denied = analyzeModel(withOps([{ type: 'relation.add', relation: { id: 'db--web', from: 'db', to: 'web', policy: 'denied' } }]));
    expect(denied.cycles).toEqual([]);
    expect(denied.missingProtocols.map((m) => m.relation)).not.toContain('db--web');
    // Deshabilitada tampoco es una dependencia; opcional o condicional, sí.
    const off = analyzeModel(withOps([{ type: 'relation.add', relation: { id: 'db--web', from: 'db', to: 'web', policy: 'disabled' } }]));
    expect(off.cycles).toEqual([]);
    const maybe = analyzeModel(withOps([{ type: 'relation.add', relation: { id: 'db--web', from: 'db', to: 'web', policy: 'optional' } }]));
    expect(maybe.cycles).toHaveLength(1);
  });

  it('un protocolo en claro que está denegado no se avisa', () => {
    const codes = (http: object | null) => {
      const model = withOps([{ type: 'relation.update', id: 'web--api', patch: { protocols: [{ id: 'https', ports: [443] }, ...(http ? [{ id: 'http', ports: [80], ...http }] : [])] } }]);
      return analysisDiagnostics(analyzeModel(model), model).filter((d) => d.entity?.id === 'web--api').map((d) => d.code);
    };
    expect(codes({})).toContain('plaintext');
    // Denegado o deshabilitado, por ahí no pasa nada: queda igual que sin declararlo.
    expect(codes(null)).not.toContain('plaintext');
    expect(codes({ policy: 'denied' })).toEqual(codes(null));
    expect(codes({ policy: 'disabled' })).toEqual(codes(null));
  });

  it('la demo marca flujos opcionales, deshabilitados, condicionales y denegados sin avisos', () => {
    const model = demoModel();
    expect(model.relations['vlan-cajeros--vlan-sucursales']).toMatchObject({ policy: 'denied', direction: 'bidirectional' });
    expect(model.relations['operador--fw-perimetral']).toMatchObject({ policy: 'conditional', when: 'Solo con un cambio aprobado' });
    expect(analyzeModel(model).summary).toMatchObject({ errors: 0, warnings: 0, cycles: 0 });
  });
});

describe('datos pendientes', () => {
  it('lista lo que falta de elementos, interfaces y relaciones, sin contarlo como aviso', () => {
    const model = demoModel();
    const a = analyzeModel(model);
    expect(a.pending).toEqual([
      { entity: { type: 'element', id: 'sonda-monitoreo' }, name: 'Sonda de monitoreo · eth2', interface: 'eth2', text: 'IP por asignar' },
      { entity: { type: 'element', id: 'vlan-sucursales' }, name: 'VLAN de sucursales', text: 'VLAN ID por confirmar' },
      { entity: { type: 'relation', id: 'sonda-monitoreo--enlace-sucursales' }, name: 'Sonda de monitoreo → Enlace con sucursales', text: 'Confirmar si se mide por ICMP' },
    ]);
    expect(a.summary).toMatchObject({ pending: 3, errors: 0, warnings: 0 });
    expect(findPending(model)).toEqual(a.pending);
    const infos = analysisDiagnostics(a, model).filter((d) => d.code === 'pending');
    expect(infos).toHaveLength(3);
    expect(infos[1]).toMatchObject({ severity: 'info', message: 'Pendiente en VLAN de sucursales: VLAN ID por confirmar', entity: { type: 'element', id: 'vlan-sucursales' } });
  });

  it('un elemento puede tener varios y se quitan al definirlos', () => {
    const model = withOps([{ type: 'element.update', id: 'api', patch: { pending: ['Puerto de administración', 'Dueño del servicio'] } }]);
    expect(findPending(model).map((p) => p.text)).toEqual(['Puerto de administración', 'Dueño del servicio']);
    expect(pendingText(model.elements.api!.pending)).toBe('Puerto de administración +1');
    expect(pendingText(undefined)).toBe('');
    const done = applyOps(model, [{ type: 'element.update', id: 'api', patch: { pending: null } }]).model;
    expect(findPending(done)).toEqual([]);
    expect('pending' in done.elements.api!).toBe(false);
    expect(analyzeModel(sampleModel()).summary.pending).toBe(0);
  });

  it('la etiqueta de la flecha lo dice en un renglón propio', () => {
    const model = demoModel();
    const rel = model.relations['sonda-monitoreo--enlace-sucursales']!;
    const parts = edgeLabelParts({ relations: [rel], implied: false });
    expect(parts).toMatchObject({ label: 'Mide el enlace', pending: 'Confirmar si se mide por ICMP' });
    const { pending: _pending, ...plain } = parts;
    expect(edgeLabelBlockSize(parts)!.height).toBeGreaterThan(edgeLabelBlockSize(plain)!.height);
    expect(edgeLabelBlockSize(parts)!.width).toBeGreaterThan(edgeLabelBlockSize(plain)!.width);
    // Agrupada con otras, la flecha no es de una relación sola: no lo lleva.
    expect(edgeLabelParts({ relations: [rel, model.relations['fw-perimetral--sonda-monitoreo']!], implied: true }).pending).toBeUndefined();
    expect(edgeLabelBlockSize({ tech: '', techLines: [], pending: 'Puerto por confirmar' })).not.toBeNull();
  });
});

describe('amenazas en el análisis', () => {
  it('las lista con dónde cae cada una y cuenta las que quedan sin control', () => {
    const a = analyzeModel(demoModel());
    expect(a.summary).toMatchObject({ threats: 2, openThreats: 0, warnings: 0 });
    expect(a.threats.map((t) => `${t.id} ${t.name}`)).toEqual(['T-07 Sonda de monitoreo', 'T-02 Operador de soporte → Firewall perimetral']);
    const open = applyOps(demoModel(), [{ type: 'element.update', id: 'cajeros', patch: { threats: [{ id: 'T-20', title: 'Acceso físico', severity: 'critical' }] } }]).model;
    const b = analyzeModel(open);
    expect(b.summary).toMatchObject({ threats: 3, openThreats: 1, warnings: 1 });
    expect(b.violations.map((d) => d.code)).toEqual(['threat-uncontrolled']);
    expect(analyzeModel(sampleModel()).summary).toMatchObject({ threats: 0, openThreats: 0 });
  });
});
