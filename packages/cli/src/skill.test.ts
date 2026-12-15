import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { crc32, inflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { SKILL_ZIP, agentFiles, skillFiles, skillZip, zip } from '../scripts/skill-files.ts';

// Lo que Aegon publica para los agentes de IA: la skill, su zip y `llms.txt`.

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SITE = 'https://crisd404.github.io/Aegon/';

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Lee un zip por su directorio central y devuelve cada archivo ya descomprimido. */
function unzip(archive: Buffer): Map<string, Buffer> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(archive.readUInt32LE(at)).toBe(0x02014b50);
    const crc = archive.readUInt32LE(at + 16);
    const packed = archive.readUInt32LE(at + 20);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.toString('utf8', at + 46, at + 46 + nameLength);
    const dataAt = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const data = inflateRawSync(archive.subarray(dataAt, dataAt + packed));
    expect(data.length).toBe(size);
    expect(crc32(data)).toBe(crc);
    files.set(name, data);
    at += 46 + nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
  }
  return files;
}

/** Destinos de los enlaces Markdown de un texto, sin el ancla. */
function linkTargets(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!.split('#')[0]!).filter(Boolean);
}

describe('zip de la skill', () => {
  it('guarda cada archivo tal cual, con nombres en UTF-8', () => {
    const files = [
      { path: 'aegon/SKILL.md', data: Buffer.from('# Aegon\n'.repeat(200)) },
      { path: 'aegon/references/año.md', data: Buffer.from('ñandú', 'utf8') },
      { path: 'aegon/vacío.txt', data: Buffer.alloc(0) },
    ];
    const out = unzip(zip(files, new Date(2026, 0, 2, 3, 4, 6)));
    expect([...out.keys()]).toEqual(files.map((f) => f.path));
    for (const file of files) expect(out.get(file.path)!.equals(file.data)).toBe(true);
  });

  it('trae la carpeta aegon/ entera: guía, referencias, ejemplos y la CLI', () => {
    const out = unzip(skillZip(ROOT));
    const names = [...out.keys()];
    expect(names.every((name) => name.startsWith('aegon/'))).toBe(true);
    expect(names).toEqual(skillFiles(ROOT).map((f) => `aegon/${f.path}`));
    for (const needed of ['SKILL.md', 'LICENSE', 'bin/aegon.mjs', 'references/material.md', 'references/modeling.md', 'references/cli.md', 'references/repair.md', 'examples/respaldo-datacenter.mjs', 'examples/tienda-online.mjs']) {
      expect(names).toContain(`aegon/${needed}`);
    }
    expect(out.get('aegon/SKILL.md')!.equals(readFileSync(join(ROOT, 'skills/aegon/SKILL.md')))).toBe(true);
  });
});

describe('lo que el sitio publica para un agente', () => {
  const published = new Map(agentFiles(ROOT).map((f) => [f.path, f.data]));

  it('llms.txt, la skill archivo por archivo y el zip', () => {
    expect(published.get('llms.txt')!.equals(readFileSync(join(ROOT, 'llms.txt')))).toBe(true);
    expect(published.has('skills/aegon/SKILL.md')).toBe(true);
    expect(published.has('skills/aegon/bin/aegon.mjs')).toBe(true);
    expect(unzip(published.get(SKILL_ZIP)!).has('aegon/SKILL.md')).toBe(true);
  });

  it('los enlaces relativos de la skill llevan a archivos de la skill', () => {
    const names = new Set(skillFiles(ROOT).map((f) => f.path));
    for (const file of skillFiles(ROOT).filter((f) => f.path.endsWith('.md'))) {
      for (const target of linkTargets(file.data.toString('utf8'))) {
        if (/^[a-z]+:/i.test(target)) continue;
        const resolved = posix.normalize(posix.join(posix.dirname(file.path), target));
        expect(names.has(resolved), `${file.path} enlaza a ${target}`).toBe(true);
      }
    }
  });

  it('cada URL de llms.txt existe en el sitio o en el repo', () => {
    const urls = [...readFileSync(join(ROOT, 'llms.txt'), 'utf8').matchAll(/https:\/\/[^\s)>`]+/g)].map((m) => m[0]);
    const inSite = urls.filter((u) => u.startsWith(SITE) && u !== SITE).map((u) => u.slice(SITE.length));
    const inRepo = urls.flatMap((u) => u.match(/^https:\/\/(?:raw\.githubusercontent\.com\/CrisD404\/Aegon\/main|github\.com\/CrisD404\/Aegon\/(?:blob|tree)\/main)\/(.+)$/)?.[1] ?? []);
    expect(inSite).toContain('skills/aegon/SKILL.md');
    expect(inSite).toContain(SKILL_ZIP);
    expect(inRepo).toContain('docs/format.md');
    for (const path of inSite) expect(published.has(path), `el sitio no publica ${path}`).toBe(true);
    for (const path of inRepo) expect(existsSync(join(ROOT, path)), `el repo no tiene ${path}`).toBe(true);
  });
});

describe('ejemplos de la skill', () => {
  // Cada ejemplo termina en la compuerta (`validate --strict --info` y `lint`) y corta con el
  // código de la CLI si algo falla: salir con 0 es haberla pasado, con la CLI empaquetada.
  it.concurrent.each(['respaldo-datacenter', 'tienda-online'])(
    '%s corre y pasa la compuerta',
    async (name) => {
      const dir = mkdtempSync(join(tmpdir(), 'aegon-ej-'));
      temps.push(dir);
      const { stdout } = await promisify(execFile)(process.execPath, [join(ROOT, 'skills/aegon/examples', `${name}.mjs`), join(dir, 'ws')], { maxBuffer: 16 * 1024 * 1024 });
      expect(stdout).toContain('✓ Sin errores ni avisos');
      expect(stdout).toMatch(/✓ 0 errores · 0 avisos/);
      expect(existsSync(join(dir, 'ws', 'aegon.yaml'))).toBe(true);
    },
    120_000,
  );
});
