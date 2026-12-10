import { describe, expect, it } from 'vitest';
import { demoModel } from './demo.ts';
import { searchMatches } from '../canvas/search.ts';
import { nextSecurityId, parseEntry, securityIds, zonesOf } from './security.ts';

describe('altas de amenazas y controles desde un campo', () => {
  it('separa el ID del título', () => {
    expect(parseEntry('T-07 Movimiento lateral')).toEqual({ id: 'T-07', title: 'Movimiento lateral' });
    expect(parseEntry('C2: Filtro por interfaz')).toEqual({ id: 'C2', title: 'Filtro por interfaz' });
    expect(parseEntry('  T-7   -   Fuga de datos ')).toEqual({ id: 'T-7', title: 'Fuga de datos' });
    expect(parseEntry('C-05')).toEqual({ id: 'C-05', title: '' });
    // Sin un ID al principio, todo es el título.
    expect(parseEntry('Movimiento lateral entre redes')).toEqual({ title: 'Movimiento lateral entre redes' });
    expect(parseEntry('3 intentos fallidos de acceso')).toEqual({ title: '3 intentos fallidos de acceso' });
    expect(parseEntry('   ')).toBeNull();
  });

  it('el ID nuevo sigue la serie del modelo', () => {
    const model = demoModel();
    expect(securityIds(model, 'threats').sort()).toEqual(['T-02', 'T-07']);
    expect(securityIds(model, 'controls').sort()).toEqual(['C-02', 'C-05']);
    expect(nextSecurityId('T', securityIds(model, 'threats'))).toBe('T-08');
    expect(nextSecurityId('C', securityIds(model, 'controls'))).toBe('C-06');
    expect(nextSecurityId('T', [])).toBe('T-01');
    expect(nextSecurityId('T', ['T9', 't-12', 'X-40'])).toBe('T-13');
  });

  it('sugiere las zonas que ya usa el modelo', () => {
    expect(zonesOf(demoModel())).toEqual(['Gestión', 'Restringida']);
  });

  it('el lienzo se busca por zona, amenaza o control', () => {
    const model = demoModel();
    const view = model.views['datacenter-red-prod']!;
    expect(searchMatches(model, view, 'restringida').sort()).toEqual(['vlan-cajeros', 'vlan-sucursales']);
    expect(searchMatches(model, view, 'T-07')).toEqual(['sonda-monitoreo']);
    expect(searchMatches(model, view, 'c-05').sort()).toEqual(['fw-perimetral', 'sonda-monitoreo']);
    expect(searchMatches(model, view, 'forwarding')).toEqual(['sonda-monitoreo']);
  });
});
