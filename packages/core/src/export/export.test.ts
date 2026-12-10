import { describe, expect, it } from 'vitest';
import { applyOp } from '../ops/index.ts';
import { demoModel } from '../demo.ts';
import { sampleModel } from '../test-fixtures.ts';
import { exportModel, toJson, toMermaid, toPlantUml, toStructurizr } from './index.ts';

describe('exportadores', () => {
  it('Mermaid: marco del sistema, formas por tipo, implícitas punteadas y externos', () => {
    const text = toMermaid(sampleModel(), 'banking-containers');
    expect(text).toContain('subgraph banking["Home Banking · Sistema"]');
    expect(text).toContain('db[("<b>Banking DB</b><br/>[Base de datos: PostgreSQL]")]');
    expect(text).toContain('web -->|"Llama<br/>[HTTPS]"| api');
    expect(text).toContain('api -.->|"Consulta saldos"| core');
    expect(text).toContain('class core external');
  });

  it('Mermaid evita palabras reservadas como ID', () => {
    const model = applyOp(sampleModel(), { type: 'element.add', element: { id: 'end', kind: 'system', name: 'Fin' } }).model;
    const withNode = applyOp(model, { type: 'view.place', view: 'landscape', nodes: { end: { x: 0, y: 0 } } }).model;
    expect(toMermaid(withNode, 'landscape')).toContain('end_["<b>Fin</b>');
  });

  it('C4-PlantUML: macros por tipo y nivel, límites y relaciones bidireccionales', () => {
    const model = applyOp(demoModel(), { type: 'relation.update', id: 'web-app--api-gateway', patch: { direction: 'bidirectional' } }).model;
    const text = toPlantUml(model, 'home-banking-containers');
    expect(text).toContain('System_Boundary(home_banking, "Home Banking") {');
    expect(text).toContain('ContainerQueue(eventos, "Eventos de pagos", "Apache Kafka"');
    expect(text).toContain('Person_Ext(cliente, "Cliente", "Persona o empresa con cuenta")');
    expect(text).toContain('BiRel(web_app, api_gateway, "Llama", "HTTPS")');
    expect(text.trimEnd().endsWith('@enduml')).toBe(true);
  });

  it('Structurizr: jerarquía, grupos, sin relaciones padre-hijo y vistas por nivel', () => {
    const model = applyOp(demoModel(), { type: 'relation.add', relation: { id: 'web-app--home-banking', from: 'web-app', to: 'home-banking' } }).model;
    const text = toStructurizr(model);
    expect(text).toContain('group "AWS" {');
    expect(text).toMatch(/home_banking = softwareSystem "Home Banking" .* \{\n\s+api_gateway = container/);
    expect(text).toContain('pagos_api = container "Pagos API"');
    expect(text).toContain('transfer_controller = component "Transfer Controller"');
    expect(text).not.toContain('web_app -> home_banking');
    expect(text).toContain('systemLandscape "landscape" "Landscape" {');
    expect(text).toContain('component pagos_api "pagos-api-components"');
  });

  it('JSON con todo el modelo ordenado', () => {
    const parsed = JSON.parse(toJson(sampleModel()));
    expect(parsed.elements.map((e: { id: string }) => e.id)).toEqual(['accounts', 'api', 'aws', 'banking', 'core', 'core-gw', 'customer', 'db', 'web']);
    expect(JSON.parse(toJson(sampleModel(), 'landscape')).views).toHaveLength(1);
  });

  it('errores claros: lienzo inexistente o formato desconocido', () => {
    expect(() => exportModel(sampleModel(), 'mermaid', { view: 'nada' })).toThrow('No existe el lienzo "nada"');
    expect(() => exportModel(sampleModel(), 'svg' as never)).toThrow('Formato desconocido');
  });
});

describe('política de los flujos en los exportadores', () => {
  it('Mermaid: lo denegado termina en cruz y lo opcional va punteado', () => {
    const text = toMermaid(demoModel(), 'datacenter-red-prod');
    expect(text).toMatch(/vlan_cajeros x--x\|"\[Denegado\] Sin tránsito"\| vlan_sucursales/);
    expect(text).toMatch(/sonda_monitoreo -\.->\|"\[Opcional\] Mide el enlace<br\/>\[ICMP\]"\| enlace_sucursales/);
    expect(text).toContain('[Condicional] F-01: Administra la sonda (Solo con un cambio aprobado)');
    // El protocolo que no sigue a su flecha lo dice al lado.
    expect(text).toContain('SNMP :161 (FW-0150) · SSH :22 (denegado)');
    expect(text).toContain('HTTPS :443 · Syslog :514 (deshabilitado)');
  });

  it('C4-PlantUML y Structurizr lo dicen en el texto de la relación', () => {
    expect(toPlantUml(demoModel(), 'datacenter-red-prod')).toContain('"[Denegado] Sin tránsito"');
    expect(toStructurizr(demoModel())).toContain('"[Denegado] Sin tránsito"');
    // Lo permitido no cambia.
    expect(toMermaid(sampleModel(), 'banking-containers')).toContain('web -->|"Llama<br/>[HTTPS]"| api');
  });
});

describe('notas del lienzo en los formatos de texto', () => {
  const model = demoModel();
  const VIEW = 'datacenter-red-prod';

  it('Mermaid: un recuadro aparte, unido al elemento del que habla', () => {
    const out = exportModel(model, 'mermaid', { view: VIEW });
    // Anclada a un marco: lo nombra, sin línea. Anclada a un elemento: línea punteada.
    expect(out).toContain('nota1["<b>Sonda de monitoreo</b><br/>Sin ruteo entre redes. La sonda no hace forwarding, bridge ni NAT."]');
    expect(out).toContain('nota2["Única entrada de administración: no hay otro camino a la VLAN de gestión."]');
    expect(out).toContain('nota2 -.- fw_perimetral');
    expect(out).not.toContain('nota1 -.-');
    expect(out).toContain('class nota1,nota2 note');
  });

  it('PlantUML: una nota suelta, con su línea', () => {
    const out = exportModel(model, 'plantuml-c4', { view: VIEW });
    expect(out).toContain('note "<b>Sonda de monitoreo</b>\\nSin ruteo entre redes. La sonda no hace forwarding, bridge ni NAT." as nota1');
    expect(out).toContain('nota2 .. fw_perimetral');
    expect(out.trimEnd().endsWith('@enduml')).toBe(true);
  });

  it('sin notas, la salida no cambia', () => {
    expect(exportModel(model, 'mermaid', { view: 'landscape' })).not.toContain('classDef note');
    expect(exportModel(model, 'plantuml-c4', { view: 'landscape' })).not.toContain('note "');
  });

  it('JSON las lleva tal cual', () => {
    expect(JSON.parse(exportModel(model, 'json', { view: VIEW })).views[0].notes['sin-ruteo']).toMatchObject({ element: 'sonda-monitoreo', tone: 'danger' });
  });
});

describe('datos de red en los formatos de texto', () => {
  it('la VLAN y la puerta de enlace van con las direcciones de la red', () => {
    const out = exportModel(demoModel(), 'mermaid', { view: 'datacenter-red-prod' });
    expect(out).toContain('VLAN 110 · 10.50.10.0/24 · gw 10.50.10.1');
    expect(exportModel(demoModel(), 'plantuml-c4', { view: 'datacenter-red-prod' })).toContain('VLAN 120');
  });
});

describe('trazabilidad en los formatos de texto', () => {
  it('los identificadores van delante de la etiqueta y los de un protocolo, con él', () => {
    const mermaid = exportModel(demoModel(), 'mermaid', { view: 'datacenter-red-prod' });
    expect(mermaid).toContain('"F-03: Consulta el estado<br/>[SNMP :161 (FW-0150) · SSH :22 (denegado)]"');
    expect(mermaid).toContain('[HTTPS :8443 (FW-0142)]');
    const plantuml = exportModel(demoModel(), 'plantuml-c4', { view: 'datacenter-red-prod' });
    expect(plantuml).toContain('F-01: Administra la sonda');
    expect(plantuml).toContain('HTTPS :8443 (FW-0142)');
    // Una relación sin identificadores queda como estaba.
    expect(mermaid).toContain('|"Deja pasar<br/>[HTTPS :8443]"|');
  });

  it('la zona de confianza va con los datos del marco', () => {
    const mermaid = exportModel(demoModel(), 'mermaid', { view: 'datacenter-red-prod' });
    expect(mermaid).toContain('Zona Restringida · VLAN 120 · 10.50.20.0/24 · gw 10.50.20.1');
    expect(mermaid).toContain('Zona Gestión · VLAN 110');
  });
});
