import { describe, expect, it } from 'vitest';
import { channelFields, relationChannels, relationTechLines, relationTechRows } from '../catalog/index.ts';
import { demoModel } from '../demo.ts';
import { edgeLabelBlockSize, edgeLabelParts } from '../layout/elk.ts';
import type { Model } from '../model/index.ts';
import { applyOp, type Op } from '../ops/index.ts';
import { validateModel } from '../rules/index.ts';
import { Relation } from '../schema/index.ts';
import { controlIndex, findThreats, isOpenThreat, relationRefs, securityDiagnostics, shieldLines, shieldOf, shieldText, threatLine, zoneLabel } from './index.ts';

const run = (model: Model, op: Op): Model => applyOp(model, op).model;

describe('trazabilidad con el modelado de amenazas', () => {
  const model = demoModel();

  it('la demo registra amenazas con sus controles y no avisa nada', () => {
    expect(findThreats(model)).toEqual([
      { entity: { type: 'element', id: 'sonda-monitoreo' }, name: 'Sonda de monitoreo', id: 'T-07', title: 'Movimiento lateral entre redes a través de la sonda', severity: 'high', controls: ['C-02', 'C-05'], missing: [], open: false },
      { entity: { type: 'relation', id: 'equipo-redes--fw-perimetral' }, name: 'Equipo de redes → Firewall perimetral', id: 'T-02', title: 'Administración sin un cambio aprobado', severity: 'medium', controls: ['C-05'], missing: [], open: false },
    ]);
    expect([...controlIndex(model).keys()].sort()).toEqual(['C-02', 'C-05']);
    expect(controlIndex(model).get('C-05')![0]).toMatchObject({ entity: { type: 'element', id: 'fw-perimetral' }, name: 'Firewall perimetral' });
    expect(securityDiagnostics(model)).toEqual([]);
    expect(validateModel(model).filter((d) => d.severity !== 'info')).toEqual([]);
  });

  it('avisa una amenaza que apunta a un control que nadie declara', () => {
    const bad = run(model, { type: 'element.update', id: 'fw-perimetral', patch: { controls: null } });
    const found = securityDiagnostics(bad);
    expect(found.map((d) => [d.code, d.severity, d.entity?.id])).toEqual([
      ['threat-control-missing', 'warning', 'sonda-monitoreo'],
      ['threat-control-missing', 'warning', 'equipo-redes--fw-perimetral'],
    ]);
    expect(found[0]!.message).toContain('T-07');
    expect(found[0]!.message).toContain('"C-05"');
    expect(findThreats(bad)[0]).toMatchObject({ missing: ['C-05'], open: false });
  });

  it('avisa una amenaza alta o crítica sin control, y no una media o baja', () => {
    const threats = [
      { id: 'T-20', title: 'Acceso físico al cajero', severity: 'critical' as const },
      { id: 'T-21', title: 'Lectura del tráfico de estado', severity: 'low' as const },
      { id: 'T-22', title: 'Sin severidad todavía' },
    ];
    const open = run(model, { type: 'element.update', id: 'cajeros', patch: { threats } });
    const found = securityDiagnostics(open);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', code: 'threat-uncontrolled', entity: { type: 'element', id: 'cajeros' } });
    expect(found[0]!.message).toBe('La amenaza T-20 de "Cajeros automáticos" es crítica y no tiene ningún control');
    expect(threats.map(isOpenThreat)).toEqual([true, false, false]);
    // Con un control, deja de estar abierta (y el escudo deja de ir en rojo).
    const closed = run(open, { type: 'element.update', id: 'cajeros', patch: { threats: [{ ...threats[0]!, controls: ['C-02'] }] } });
    expect(securityDiagnostics(closed)).toEqual([]);
    expect(shieldOf(open.elements.cajeros!)).toEqual({ threats: 3, controls: 0, open: true });
    expect(shieldOf(closed.elements.cajeros!)).toEqual({ threats: 1, controls: 0, open: false });
  });

  it('el escudo dice cuántas amenazas hay o, sin amenazas, cuántos controles se aplican', () => {
    expect(shieldOf(model.elements['sonda-monitoreo']!)).toEqual({ threats: 1, controls: 1, open: false });
    expect(shieldOf(model.elements['fw-perimetral']!)).toEqual({ threats: 0, controls: 1, open: false });
    expect(shieldOf(model.elements['consola-monitoreo']!)).toBeUndefined();
    expect(shieldText({ threats: 1, controls: 1, open: false })).toBe('1 amenaza');
    expect(shieldText({ threats: 2, controls: 0, open: true })).toBe('2 amenazas, alguna alta o crítica sin control');
    expect(shieldText({ threats: 0, controls: 3, open: false })).toBe('3 controles');
    expect(threatLine({ id: 'T-07', title: 'Movimiento lateral', severity: 'high', controls: ['C-02'] })).toBe('T-07 · Movimiento lateral (alta) → C-02');
    expect(threatLine({ id: 'T-08', title: 'Fuga', severity: 'critical' })).toBe('T-08 · Fuga (crítica) → sin control');
    expect(shieldLines(model.elements['sonda-monitoreo']!)).toEqual([
      'Amenazas:',
      '· T-07 · Movimiento lateral entre redes a través de la sonda (alta) → C-02, C-05',
      'Controles:',
      '· C-02 · Sin ruteo entre interfaces: forwarding, bridge y NAT deshabilitados',
    ]);
  });

  it('la zona se lee sin repetir "zona"', () => {
    expect(zoneLabel('Restringida')).toBe('Zona Restringida');
    expect(zoneLabel('Zona de gestión')).toBe('Zona de gestión');
    expect(zoneLabel(' DMZ ')).toBe('Zona DMZ');
    expect(model.elements['vlan-cajeros']).toMatchObject({ zone: 'Restringida' });
  });
});

describe('identificadores visibles de un flujo', () => {
  const model = demoModel();
  const rel = model.relations['equipo-redes--fw-perimetral']!;

  it('junta los de la relación y los de cada protocolo, de ida y de vuelta', () => {
    expect(relationRefs(rel)).toEqual(['F-01', 'FW-0142']);
    expect(relationRefs({ refs: ['F-09'], protocols: ['https', { id: 'ssh', refs: ['FW-1', 'F-09'] }], direction: 'bidirectional', back: { protocols: [{ id: 'smb', ports: [445], refs: ['FW-2'] }] } })).toEqual(['F-09', 'FW-1', 'FW-2']);
    // La vuelta de una relación de un solo sentido no cuenta.
    expect(relationRefs({ protocols: ['https'], back: { protocols: [{ id: 'smb', refs: ['FW-2'] }] } })).toEqual([]);
  });

  it('los de un protocolo se conservan al editar sus puertos y van en su renglón', () => {
    const channels = relationChannels(rel);
    expect(channels).toEqual([{ id: 'https', ports: [8443], refs: ['FW-0142'] }]);
    expect(channelFields(channels)).toEqual({ protocols: [{ id: 'https', ports: [8443], refs: ['FW-0142'] }], ports: null });
    // Un protocolo sin puertos pero con identificador no se junta con los demás: tiene su renglón.
    const rows = relationTechRows({ protocols: ['rest', 'https', { id: 'grpc', refs: ['FW-7'] }] });
    expect(rows).toEqual([{ text: 'REST/JSON, HTTPS' }, { text: 'gRPC', refs: ['FW-7'] }]);
    expect(relationTechLines({ protocols: [{ id: 'syslog', ports: [514], policy: 'disabled', refs: ['FW-9'] }, { id: 'https', ports: [443] }] })).toEqual(['Syslog :514 (FW-9, deshabilitado)', 'HTTPS :443']);
  });

  it('la etiqueta de la flecha los lleva delante, con el escudo', () => {
    const parts = edgeLabelParts({ relations: [rel], implied: false });
    expect(parts).toMatchObject({ refs: ['F-01'], lineRefs: [['FW-0142']], shield: { threats: 1, controls: 0, open: false }, label: 'Administra la sonda' });
    const { refs: _refs, shield: _shield, lineRefs: _lineRefs, ...plain } = parts;
    const size = edgeLabelBlockSize(parts)!;
    const before = edgeLabelBlockSize(plain)!;
    // El renglón de chips suma 17, y el identificador del protocolo hace 2 px más alto su renglón.
    expect(size.height).toBe(before.height + 17 + 2);
    expect(size.width).toBeGreaterThanOrEqual(before.width);
    // Solos, los chips también hacen etiqueta.
    expect(edgeLabelBlockSize({ tech: '', techLines: [], refs: ['F-01'] })).not.toBeNull();
    // Muchos identificadores hacen más de un renglón sin pasar el ancho máximo.
    const many = edgeLabelBlockSize({ tech: '', techLines: [], refs: ['FW-0142', 'FW-0143', 'FW-0144', 'FW-0145', 'FW-0146'] })!;
    expect(many.width).toBeLessThanOrEqual(200);
    expect(many.height).toBe(2 * 17 + 11);
    // Un renglón de protocolo con puerto, dos identificadores y su política no entra en el ancho
    // máximo: sus piezas bajan de renglón en vez de salirse de la etiqueta.
    const short = edgeLabelBlockSize({ tech: '', techLines: ['Syslog :514'], lineRefs: [['F-03']] })!;
    const long = edgeLabelBlockSize({ tech: '', techLines: ['Syslog :514'], lineRefs: [['F-03', 'FW-0142']], marks: [{ policy: 'disabled' }] })!;
    expect(short).toEqual({ width: 133, height: 15 + 11 });
    expect(long).toEqual({ width: 200, height: 15 + 13 + 11 });
    // Con la flechita de sentido delante (ida y vuelta) hay menos lugar: baja un identificador antes.
    expect(edgeLabelBlockSize({ tech: '', techLines: ['Syslog :514'], lineRefs: [['F-03', 'FW-0142']], marks: [{ policy: 'disabled' }] }, true)).toEqual({ width: 200, height: 15 + 15 + 11 });
    // Un protocolo que solo no entra se parte por sus espacios.
    expect(edgeLabelBlockSize({ tech: '', techLines: ['HTTPS :443, :8443, :9443, :10443, :11443'] })).toEqual({ width: 200, height: 2 * 13 + 11 });
    // Agrupada con otras relaciones, la flecha no dice de quién son.
    const grouped = edgeLabelParts({ relations: [rel, model.relations['fw-perimetral--sonda-monitoreo']!], implied: true });
    expect(grouped.refs).toBeUndefined();
    expect(grouped.shield).toBeUndefined();
  });

  it('el esquema acota los identificadores y exige título en amenazas y controles', () => {
    const base = { id: 'a--b', from: 'a', to: 'b' };
    expect(Relation.safeParse({ ...base, refs: ['F-03'], threats: [{ id: 'T-1', title: 'X', severity: 'high', controls: ['C-1'] }], controls: [{ id: 'C-1', title: 'Y' }] }).success).toBe(true);
    expect(Relation.safeParse({ ...base, refs: [''] }).success).toBe(false);
    expect(Relation.safeParse({ ...base, refs: ['x'.repeat(41)] }).success).toBe(false);
    expect(Relation.safeParse({ ...base, threats: [{ id: 'T-1' }] }).success).toBe(false);
    expect(Relation.safeParse({ ...base, threats: [{ id: 'T-1', title: 'X', severity: 'urgente' }] }).success).toBe(false);
    expect(Relation.safeParse({ ...base, controls: [{ id: 'C-1' }] }).success).toBe(false);
  });
});
