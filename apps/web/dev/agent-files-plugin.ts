import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { agentFiles } from '../../../packages/cli/scripts/skill-files.ts';

/**
 * Solo en el build: deja en el sitio lo que lee un agente de IA que llega por la URL. `llms.txt`,
 * la skill archivo por archivo (`skills/aegon/…`) y `aegon-skill.zip`, copiados de la raíz del
 * repo y de `skills/aegon` (la única fuente: no hay copias en `public/`).
 */
export function agentFilesPlugin(): Plugin {
  let repoRoot = '';
  return {
    name: 'aegon-agent-files',
    apply: 'build',
    configResolved(config) {
      repoRoot = resolve(config.root, '../..');
    },
    generateBundle() {
      // El build que Tauri lanza para la app de escritorio no los necesita: nadie los pide por URL.
      if (process.env.TAURI_ENV_PLATFORM) return;
      for (const file of agentFiles(repoRoot)) this.emitFile({ type: 'asset', fileName: file.path, source: file.data });
    },
  };
}
