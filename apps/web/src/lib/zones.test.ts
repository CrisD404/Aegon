import { describe, expect, it } from 'vitest';
import { demoModel } from './demo.ts';
import { searchMatches } from '../canvas/search.ts';
import { zonesOf } from './zones.ts';

describe('zona de confianza', () => {
  it('sugiere las zonas que ya usa el modelo', () => {
    expect(zonesOf(demoModel())).toEqual(['Gestión', 'Restringida']);
  });

  it('el lienzo se busca por zona', () => {
    const model = demoModel();
    const view = model.views['datacenter-red-prod']!;
    expect(searchMatches(model, view, 'restringida').sort()).toEqual(['vlan-cajeros', 'vlan-sucursales']);
  });
});
