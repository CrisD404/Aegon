import { describe, expect, it } from 'vitest';
import { edgeLabelParts, edgeLabelSize, edgeLabelSizes } from '../layout/elk.ts';
import { invertRelationPatch } from '../ops/commands.ts';
import type { Relation } from '../schema/index.ts';
import { InfraNode } from '../schema/index.ts';
import { Relation as RelationSchema } from '../schema/index.ts';
import {
  carriesTraffic,
  channelFields,
  findProtocol,
  protocolIds,
  relationBack,
  relationBackWith,
  relationChannels,
  relationPolicies,
  relationPolicy,
  relationPorts,
  relationTechLines,
  relationTechRows,
  relationTechnology,
  relationTechnologyBothWays,
  relationUsage,
} from './index.ts';

const rel = (fields: Partial<Relation>): Relation => ({ id: 'a--b', from: 'a', to: 'b', ...fields });

describe('protocolos con sus puertos', () => {
  it('el formato acepta el ID solo o el ID con sus puertos', () => {
    const ok = RelationSchema.safeParse(rel({ protocols: ['https', { id: 'dns', ports: [53] }], ports: [8080] }));
    expect(ok.success).toBe(true);
    // Un protocolo con la lista de puertos vacía no dice nada: se escribe el ID solo.
    expect(RelationSchema.safeParse(rel({ protocols: [{ id: 'dns', ports: [] }] })).success).toBe(false);
    expect(RelationSchema.safeParse(rel({ protocols: [{ id: 'dns', ports: [70000] }] })).success).toBe(false);
  });

  it('cada protocolo queda con los puertos que se le declararon', () => {
    const r = rel({ protocols: [{ id: 'dns', ports: [53] }, { id: 'ntp', ports: [123] }, { id: 'ldap', ports: [389, 636] }] });
    expect(relationChannels(r)).toEqual([
      { id: 'dns', ports: [53] },
      { id: 'ntp', ports: [123] },
      { id: 'ldap', ports: [389, 636] },
    ]);
    expect(relationTechLines(r)).toEqual(['DNS :53', 'NTP :123', 'LDAP :389, :636']);
    expect(relationTechnology(r)).toBe('DNS :53 · NTP :123 · LDAP :389, :636');
    expect(protocolIds(r)).toEqual(['dns', 'ntp', 'ldap']);
    expect(relationPorts(r)).toEqual([53, 123, 389, 636]);
  });

  it('lo que ya estaba cargado se lee igual que antes cuando no hay duda', () => {
    // Un solo protocolo: los puertos sueltos son suyos.
    expect(relationTechnology(rel({ protocols: ['https'], ports: [443, 80] }))).toBe('HTTPS :443, :80');
    // Sin puertos: todos los protocolos en un renglón.
    expect(relationTechLines(rel({ protocols: ['rest', 'https'] }))).toEqual(['REST/JSON, HTTPS']);
    // Solo puertos.
    expect(relationTechnology(rel({ ports: [1433] }))).toBe(':1433');
    expect(relationTechnology(rel({}))).toBe('');
  });

  it('con varios protocolos, un puerto suelto va con el que lo usa habitualmente', () => {
    const r = rel({ protocols: ['dns', 'ntp', 'ldap'], ports: [123, 53, 8443] });
    expect(relationChannels(r)).toEqual([
      { id: 'dns', ports: [53] },
      { id: 'ntp', ports: [123] },
      { id: 'ldap', ports: [] },
      { ports: [8443] },
    ]);
    // Los que quedan sin puerto van juntos y primero; lo que no se pudo asignar, al final y sin nombre.
    expect(relationTechLines(r)).toEqual(['LDAP', 'DNS :53', 'NTP :123', ':8443']);
  });

  it('un puerto declarado no se pisa con uno suelto', () => {
    const r = rel({ protocols: [{ id: 'https', ports: [8443] }, 'ssh'], ports: [443, 22] });
    expect(relationChannels(r)).toEqual([
      { id: 'https', ports: [8443] },
      { id: 'ssh', ports: [22] },
      { ports: [443] },
    ]);
  });

  it('los canales vuelven a los campos del formato sin perder nada', () => {
    const channels = [{ id: 'https', ports: [] }, { id: 'dns', ports: [53, 53] }, { ports: [8080] }];
    expect(channelFields(channels)).toEqual({ protocols: ['https', { id: 'dns', ports: [53] }], ports: [8080] });
    expect(channelFields([])).toEqual({ protocols: null, ports: null });
    // Ida y vuelta: lo declarado se lee igual.
    const fields = channelFields([{ id: 'dns', ports: [53] }, { id: 'ntp', ports: [123] }]);
    expect(relationChannels(rel({ protocols: fields.protocols!, ports: fields.ports ?? undefined }))).toEqual([
      { id: 'dns', ports: [53] },
      { id: 'ntp', ports: [123] },
    ]);
  });

  it('el catálogo conoce el puerto habitual de los protocolos de red', () => {
    expect(findProtocol('dns')?.port).toBe(53);
    expect(findProtocol('ntp')?.port).toBe(123);
    expect(findProtocol('ldap')?.port).toBe(389);
    expect(findProtocol('https')?.port).toBe(443);
    expect(findProtocol('grpc')?.port).toBeUndefined();
  });

  it('la etiqueta de la flecha lleva un renglón por protocolo y resume cuando son muchos', () => {
    const three = rel({ label: 'Autentica y sincroniza', protocols: [{ id: 'dns', ports: [53] }, { id: 'ntp', ports: [123] }, { id: 'ldap', ports: [389] }] });
    const parts = edgeLabelParts({ relations: [three], implied: false });
    expect(parts.techLines).toEqual(['DNS :53', 'NTP :123', 'LDAP :389']);
    expect(parts.tech).toBe('DNS :53 · NTP :123 · LDAP :389');
    // Cada renglón suma alto a la etiqueta (para que el lienzo le deje lugar).
    const one = edgeLabelSize({ relations: [rel({ label: 'Autentica y sincroniza', protocols: [{ id: 'dns', ports: [53] }] })], implied: false })!;
    expect(edgeLabelSize({ relations: [three], implied: false })!.height).toBeGreaterThan(one.height);

    const many = rel({ protocols: ['dns', 'ntp', 'ldap', 'kerberos', 'smb', 'rdp'].map((id) => ({ id, ports: [findProtocol(id)!.port!] })) });
    expect(edgeLabelParts({ relations: [many], implied: false }).techLines).toEqual(['DNS :53', 'NTP :123', 'LDAP :389', '+3 más']);
    expect(edgeLabelParts({ relations: [many], implied: true }).techLines).toEqual([]);
  });
});

describe('ida y vuelta: cada sentido con lo suyo', () => {
  const twoWay = rel({
    label: 'Autentica',
    protocols: [{ id: 'ldap', ports: [389] }],
    direction: 'bidirectional',
    back: { label: 'Replica perfiles', protocols: [{ id: 'smb', ports: [445] }] },
  });

  it('el formato acepta la vuelta con su etiqueta y sus protocolos', () => {
    expect(RelationSchema.safeParse(twoWay).success).toBe(true);
    expect(RelationSchema.safeParse(rel({ back: { protocols: [{ id: 'smb', ports: [] }] } })).success).toBe(false);
  });

  it('la vuelta cuenta solo en una relación bidireccional y si declara algo', () => {
    expect(relationBack(twoWay)).toEqual({ label: 'Replica perfiles', protocols: [{ id: 'smb', ports: [445] }] });
    expect(relationBack({ ...twoWay, direction: undefined })).toBeUndefined();
    expect(relationBack(rel({ direction: 'bidirectional', back: {} }))).toBeUndefined();
    expect(relationBack(rel({ direction: 'bidirectional' }))).toBeUndefined();
  });

  it('la vuelta se arma por partes y desaparece cuando queda vacía', () => {
    const withProtocols = relationBackWith(undefined, { protocols: ['smb'] });
    expect(withProtocols).toEqual({ protocols: ['smb'] });
    const labelled = relationBackWith(withProtocols!, { label: 'Replica' });
    expect(labelled).toEqual({ protocols: ['smb'], label: 'Replica' });
    expect(relationBackWith(labelled!, { protocols: null })).toEqual({ label: 'Replica' });
    expect(relationBackWith({ label: 'Replica' }, { label: null })).toBeNull();
  });

  it('la etiqueta de la flecha trae cada sentido por separado', () => {
    const parts = edgeLabelParts({ relations: [twoWay], implied: false });
    expect(parts).toMatchObject({ label: 'Autentica', techLines: ['LDAP :389'] });
    expect(parts.back).toEqual({ label: 'Replica perfiles', tech: 'SMB/CIFS :445', techLines: ['SMB/CIFS :445'] });
    // De un solo sentido, o agrupada con otras, no hay vuelta que mostrar.
    expect(edgeLabelParts({ relations: [{ ...twoWay, direction: undefined }], implied: false }).back).toBeUndefined();
    expect(edgeLabelParts({ relations: [twoWay, rel({ id: 'c--d' })], implied: true }).back).toBeUndefined();
    // Cada lado suma su flechita; apiladas ocupan el alto de las dos.
    const sides = edgeLabelSizes({ relations: [twoWay], implied: false });
    const plain = edgeLabelSize({ relations: [{ ...twoWay, direction: undefined }], implied: false })!;
    expect(sides.main!.width).toBeGreaterThan(plain.width);
    expect(edgeLabelSize({ relations: [twoWay], implied: false })!.height).toBeGreaterThan(Math.max(sides.main!.height, sides.back!.height));
  });

  it('los chequeos y lo que se exporta miran los dos sentidos', () => {
    expect(relationUsage(twoWay)).toEqual({ protocols: ['ldap', 'smb'], ports: [389, 445] });
    expect(relationTechnologyBothWays(twoWay)).toBe('LDAP :389 · ← SMB/CIFS :445');
    expect(relationTechnologyBothWays(rel({ protocols: ['https'] }))).toBe('HTTPS');
  });

  it('invertir la relación intercambia la ida y la vuelta', () => {
    expect(invertRelationPatch(twoWay)).toEqual({
      from: 'b',
      to: 'a',
      label: 'Replica perfiles',
      protocols: [{ id: 'smb', ports: [445] }],
      ports: null,
      back: { label: 'Autentica', protocols: [{ id: 'ldap', ports: [389] }] },
    });
    expect(invertRelationPatch(rel({ label: 'Lee' }))).toEqual({ from: 'b', to: 'a' });
  });
});

describe('política de un flujo', () => {
  const edge = (r: Relation) => ({ relations: [r], implied: false });

  it('el formato la acepta en la relación y en cada protocolo', () => {
    const ok = RelationSchema.safeParse(
      rel({ policy: 'conditional', when: 'Solo en la ventana de cambios', protocols: [{ id: 'ssh', policy: 'denied' }, { id: 'syslog', ports: [514], policy: 'disabled', when: 'Se habilita si hace falta' }] }),
    );
    expect(ok.success).toBe(true);
    expect(RelationSchema.safeParse(rel({ policy: 'bloqueado' as never })).success).toBe(false);
    expect(RelationSchema.safeParse(rel({ when: '' })).success).toBe(false);
  });

  it('cada protocolo lleva la suya y vuelve igual al archivo', () => {
    const r = rel({ protocols: [{ id: 'https', ports: [443] }, { id: 'ssh', ports: [22], policy: 'denied' }] });
    expect(relationChannels(r)).toEqual([{ id: 'https', ports: [443] }, { id: 'ssh', ports: [22], policy: 'denied' }]);
    expect(channelFields(relationChannels(r)).protocols).toEqual(r.protocols);
    // Sin puertos, la política alcanza para que la entrada sea un objeto.
    expect(channelFields([{ id: 'ssh', ports: [], policy: 'denied' }]).protocols).toEqual([{ id: 'ssh', policy: 'denied' }]);
    expect(channelFields([{ id: 'rdp', ports: [], policy: 'conditional', when: 'Con ticket' }]).protocols).toEqual([{ id: 'rdp', policy: 'conditional', when: 'Con ticket' }]);
  });

  it('la flecha se dibuja como su protocolo más abierto', () => {
    expect(relationPolicy(rel({}))).toBe('allowed');
    expect(relationPolicy(rel({ policy: 'denied' }))).toBe('denied');
    expect(relationPolicy(rel({ protocols: ['https', { id: 'ssh', policy: 'denied' }] }))).toBe('allowed');
    expect(relationPolicy(rel({ policy: 'denied', protocols: ['ssh', 'rdp'] }))).toBe('denied');
    expect(relationPolicy(rel({ policy: 'denied', protocols: ['ssh', { id: 'https', policy: 'optional' }] }))).toBe('optional');
    // La vuelta también cuenta.
    expect(relationPolicy(rel({ policy: 'denied', direction: 'bidirectional', protocols: ['ssh'], back: { protocols: [{ id: 'https', policy: 'allowed' }] } }))).toBe('allowed');
    expect(relationPolicies(rel({ protocols: ['https', { id: 'ssh', policy: 'denied' }] }))).toEqual(['allowed', 'denied']);
  });

  it('lo denegado y lo deshabilitado no es una dependencia', () => {
    expect(carriesTraffic(rel({ policy: 'optional' }))).toBe(true);
    expect(carriesTraffic(rel({ policy: 'conditional', when: 'Con ticket' }))).toBe(true);
    expect(carriesTraffic(rel({ policy: 'disabled' }))).toBe(false);
    expect(carriesTraffic(rel({ policy: 'denied' }))).toBe(false);
    expect(carriesTraffic(rel({ protocols: ['https', { id: 'ssh', policy: 'denied' }] }))).toBe(true);
    // Para los chequeos solo cuentan los protocolos por los que pasa algo.
    const mixed = rel({ protocols: [{ id: 'https', ports: [443] }, { id: 'ssh', ports: [22], policy: 'denied' }, { id: 'syslog', ports: [514], policy: 'disabled' }] });
    expect(relationUsage(mixed)).toEqual({ protocols: ['https'], ports: [443] });
  });

  it('el renglón que no sigue a la flecha lo dice', () => {
    const r = rel({
      protocols: [
        { id: 'https', ports: [443] },
        { id: 'syslog', ports: [514], policy: 'disabled' },
        { id: 'ssh', ports: [22], policy: 'denied' },
        { id: 'rdp', ports: [3389], policy: 'conditional', when: 'solo con ticket' },
      ],
    });
    expect(relationTechRows(r)).toEqual([
      { text: 'HTTPS :443' },
      { text: 'Syslog :514', mark: { policy: 'disabled' } },
      { text: 'SSH :22', mark: { policy: 'denied' } },
      { text: 'RDP :3389', mark: { policy: 'conditional', when: 'solo con ticket' } },
    ]);
    expect(relationTechLines(r)).toEqual(['HTTPS :443', 'Syslog :514 (deshabilitado)', 'SSH :22 (denegado)', 'RDP :3389 (solo con ticket)']);
    expect(relationTechnologyBothWays(r)).toBe('HTTPS :443 · Syslog :514 (deshabilitado) · SSH :22 (denegado) · RDP :3389 (solo con ticket)');
    // Toda denegada, no hay nada que marcar: lo dice la flecha.
    expect(relationTechRows(rel({ policy: 'denied', protocols: [{ id: 'ssh', ports: [22] }] }))).toEqual([{ text: 'SSH :22' }]);
    // Sin puertos van juntos los que comparten política.
    expect(relationTechLines(rel({ protocols: ['https', 'grpc', { id: 'ssh', policy: 'denied' }] }))).toEqual(['HTTPS, gRPC', 'SSH (denegado)']);
  });

  it('la etiqueta del lienzo lleva las marcas y la condición', () => {
    const r = rel({ label: 'Consulta', policy: 'conditional', when: 'Solo con un cambio aprobado', protocols: [{ id: 'snmp', ports: [161] }, { id: 'ssh', ports: [22], policy: 'denied' }] });
    expect(edgeLabelParts(edge(r))).toMatchObject({ label: 'Consulta', when: 'Solo con un cambio aprobado', techLines: ['SNMP :161', 'SSH :22'], marks: [undefined, { policy: 'denied' }] });
    // Sin marcas no hay campo: lo permitido se dibuja como siempre.
    expect(edgeLabelParts(edge(rel({ label: 'Lee', protocols: ['https'] })))).toEqual({ label: 'Lee', tech: 'HTTPS', techLines: ['HTTPS'] });
    // Una denegación sin etiqueta dice lo que es.
    expect(edgeLabelParts(edge(rel({ policy: 'denied' }))).label).toBe('Denegado');
    expect(edgeLabelParts(edge(rel({ policy: 'optional' }))).label).toBeUndefined();
  });

  it('la marca y la condición ocupan lugar en la etiqueta', () => {
    const plain = edgeLabelSize(edge(rel({ label: 'Envía', protocols: [{ id: 'syslog', ports: [514] }] })))!;
    const marked = edgeLabelSize(edge(rel({ label: 'Envía', protocols: [{ id: 'https', ports: [443] }, { id: 'syslog', ports: [514], policy: 'disabled' }] })))!;
    expect(marked.width).toBeGreaterThan(plain.width);
    const bare = edgeLabelSize(edge(rel({ label: 'Administra' })))!;
    const conditioned = edgeLabelSize(edge(rel({ label: 'Administra', policy: 'conditional', when: 'Solo con un cambio aprobado' })))!;
    expect(conditioned.height).toBeGreaterThan(bare.height);
    expect(conditioned.width).toBeGreaterThan(bare.width);
  });
});

describe('catálogo de despliegue: gateways, bastión y PAM', () => {
  it('distingue el gateway de red del de APIs y suma bastión y PAM', async () => {
    const { INFRA_TYPE_LABEL, suggestDeploymentTypes } = await import('./index.ts');
    expect(INFRA_TYPE_LABEL.gateway).toBe('Gateway');
    expect(INFRA_TYPE_LABEL['api-gateway']).toBe('API gateway');
    expect(INFRA_TYPE_LABEL.bastion).toBe('Bastión / jump host');
    expect(INFRA_TYPE_LABEL.pam).toBe('PAM');
    expect(suggestDeploymentTypes('api gateway').infra).toEqual(['api-gateway']);
    expect(suggestDeploymentTypes('gateway').infra).toEqual(['gateway', 'api-gateway']);
    expect(suggestDeploymentTypes('bastión').infra).toEqual(['bastion']);
    expect(suggestDeploymentTypes('jump host').infra).toEqual(['bastion']);
    expect(suggestDeploymentTypes('pam').infra).toEqual(['pam']);
  });

  it('los archivos que ya dicen gateway siguen valiendo', () => {
    for (const type of ['gateway', 'api-gateway', 'bastion', 'pam']) {
      expect(InfraNode.safeParse({ id: 'x', kind: 'infra', name: 'X', infra: { type } }).success).toBe(true);
    }
    expect(InfraNode.safeParse({ id: 'x', kind: 'infra', name: 'X', infra: { type: 'jumpbox' } }).success).toBe(false);
  });

  it('LDAPS es un protocolo de identidad, con su puerto', () => {
    expect(findProtocol('ldaps')).toMatchObject({ name: 'LDAPS', port: 636, group: 'identity' });
    expect(findProtocol('ldap')).toMatchObject({ port: 389 });
    expect(relationTechLines({ protocols: [{ id: 'ldaps', ports: [636] }] })).toEqual(['LDAPS :636']);
  });
});
