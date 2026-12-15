// Lo que Aegon publica para los agentes de IA, leído siempre de una sola fuente: `llms.txt` (raíz
// del repo) y la carpeta `skills/aegon`. Lo usan el build de la web (que lo deja en el sitio) y
// `pnpm pack:skill` (que arma el zip del release). Solo módulos de Node: corre sin `pnpm install`.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

/** Un archivo a publicar: ruta con `/`, relativa a donde se publica, y su contenido. */
export interface PackedFile {
  path: string;
  data: Buffer;
}

/** Nombre fijo del zip: así `releases/latest/download/aegon-skill.zip` no cambia entre versiones. */
export const SKILL_ZIP = 'aegon-skill.zip';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Archivos de `skills/aegon`, con rutas relativas a esa carpeta y en orden estable. */
export function skillFiles(root: string = REPO_ROOT): PackedFile[] {
  const base = join(root, 'skills/aegon');
  const out: PackedFile[] = [];
  const walk = (dir: string, prefix: string) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      // Nada oculto ni dependencias: en un checkout limpio no hay, en una máquina de trabajo puede haber.
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      else if (entry.isFile()) out.push({ path: `${prefix}${entry.name}`, data: readFileSync(join(dir, entry.name)) });
    }
  };
  walk(base, '');
  return out;
}

/** Fecha y hora en el formato de MS-DOS que usa zip (hora local, años 1980 a 2107). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/**
 * Arma un zip (deflate, nombres en UTF-8) sin dependencias. Alcanza para archivos de texto de unos
 * pocos MB: no usa zip64 ni cifrado, y no escribe entradas de carpeta (se crean al extraer).
 */
export function zip(files: readonly PackedFile[], modified: Date = new Date()): Buffer {
  const UTF8 = 0x0800;
  const DEFLATE = 8;
  const VERSION = 20;
  const stamp = dosDateTime(modified);
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path, 'utf8');
    const packed = deflateRawSync(file.data, { level: 9 });
    const crc = crc32(file.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(UTF8, 6);
    local.writeUInt16LE(DEFLATE, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE((3 << 8) | VERSION, 4); // Hecho en Unix: los permisos van en los atributos externos.
    entry.writeUInt16LE(VERSION, 6);
    entry.writeUInt16LE(UTF8, 8);
    entry.writeUInt16LE(DEFLATE, 10);
    entry.writeUInt16LE(stamp.time, 12);
    entry.writeUInt16LE(stamp.date, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);

    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** El zip de la skill: una carpeta `aegon/` lista para descomprimir en la carpeta de skills del agente. */
export function skillZip(root: string = REPO_ROOT, modified?: Date): Buffer {
  return zip(
    skillFiles(root).map((f) => ({ path: `aegon/${f.path}`, data: f.data })),
    modified,
  );
}

/**
 * Todo lo que el sitio sirve a un agente, con rutas relativas a la raíz del sitio: `llms.txt`, la
 * skill archivo por archivo (en `skills/aegon/`, igual que en el repo) y el zip.
 */
export function agentFiles(root: string = REPO_ROOT): PackedFile[] {
  return [
    { path: 'llms.txt', data: readFileSync(join(root, 'llms.txt')) },
    ...skillFiles(root).map((f) => ({ path: `skills/aegon/${f.path}`, data: f.data })),
    { path: SKILL_ZIP, data: skillZip(root) },
  ];
}
