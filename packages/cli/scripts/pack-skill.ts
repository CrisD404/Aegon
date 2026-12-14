// Arma `aegon-skill.zip`: la carpeta `skills/aegon` lista para descomprimir en la carpeta de skills
// de un agente. Uso: `pnpm pack:skill [salida.zip]` (por defecto, `dist/aegon-skill.zip`).
//
// El sitio publica el mismo zip desde el build de la web y el release lo adjunta como archivo: los
// dos salen de `skill-files.ts`. Solo usa módulos de Node, así que corre sin `pnpm install`.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { SKILL_ZIP, skillFiles, skillZip } from './skill-files.ts';

const outFile = resolve(process.argv[2] ?? `dist/${SKILL_ZIP}`);
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, skillZip());
console.log(`✓ ${outFile} (${skillFiles().length} archivos, ${Math.round(statSync(outFile).size / 1024)} KB)`);
