#!/usr/bin/env node
// Ejemplo de la skill de Aegon: del material al diagrama, sobre un despliegue con detalle.
// Los datos son ficticios (red 10.50.x, hosts de example.com).
//
//   node examples/respaldo-datacenter.mjs <carpeta-nueva>
//
// Arriba está el MATERIAL tal como lo entregaría una persona. Cada comando de abajo lleva, a la
// derecha o encima, el dato del material que cubre: así se ve a qué campo fue cada uno y se puede
// hacer el control de cobertura del final. El método está en references/material.md.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MATERIAL = `
Proyecto: respaldo centralizado del datacenter (producción)

Hoy cada servidor guarda sus copias en su propio disco. Se agrega una plataforma de respaldo: un
servidor nuevo (bkp01) copia los servidores que ya existen y guarda las copias en una cabina
nueva, en una red aparte.

Redes del datacenter central
  Servidores   VLAN 210        10.50.10.0/24   gateway 10.50.10.1          zona Interna       existente
  Gestión      VLAN 220        10.50.20.0/24   gateway 10.50.20.1          zona Gestión       existente
  Respaldo     VLAN a asignar  10.50.30.0/24   sin gateway (no se rutea)   zona Restringida   nueva

Equipos
  bkp01      VM nueva, 8 vCPU y 32 GB. Corre el orquestador de respaldos.
             ens192 en Servidores: 10.50.10.40
             ens224 en Gestión: 10.50.20.40 (sale por el gateway de Gestión)
             ens256 en Respaldo: IP a asignar
  nas01      Cabina de almacenamiento nueva, en Respaldo: 10.50.30.10. Guarda el repositorio de copias.
  db01       Servidor existente, en Servidores: 10.50.10.21. Corre Historias clínicas.
  app01      Servidor existente, en Servidores: 10.50.10.22. Corre el Portal de turnos.
  mon01      Servidor de monitoreo existente, en Gestión: 10.50.20.30.
  bastion01  Bastión existente, en Gestión: 10.50.20.5.

Flujos
  1. bkp01 copia db01 con el agente de respaldo (TCP 9102). SSH (22) tiene que quedar bloqueado.
  2. bkp01 copia app01 con el mismo agente. El puerto en app01 está por confirmar.
  3. bkp01 escribe las copias en nas01 por NFS (2049).
  4. El operador de infraestructura entra por SSH (22) a bastion01 y, desde ahí, a la consola de
     bkp01 por HTTPS (9443).
  5. bkp01 manda una copia semanal al sitio remoto (respaldo.example.com) por SFTP (22), solo en
     la ventana de los sábados de 02:00 a 05:00.
  6. bkp01 manda alertas a mon01 por SNMP (traps, 162). Queda deshabilitado hasta la fase 2.
  7. Entre la red de Servidores y la de Respaldo no tiene que haber tránsito.

Restricciones
  - bkp01 está en las tres redes pero no rutea entre ellas (sin forwarding ni NAT).
  - Las copias se retienen 30 días.
`;

const cli = fileURLToPath(new URL('../bin/aegon.mjs', import.meta.url));
const dir = resolve(process.argv[2] ?? 'respaldo-datacenter');
const L2 = 'plataforma-de-respaldo-containers';
const DEPLOY = 'plataforma-de-respaldo-despliegue-prod';

/** Corre un comando de la CLI sobre el workspace y corta ante un código de salida distinto de 0. */
function aegon(...args) {
  console.log(`\n$ aegon ${args.map((a) => (/[\s¿?]/.test(a) ? `"${a}"` : a)).join(' ')}`);
  const run = spawnSync(process.execPath, [cli, ...args, ...(args[0] === 'init' ? [] : ['-w', dir])], { stdio: 'inherit' });
  if (run.status !== 0) process.exit(run.status ?? 1);
}

/** Cambia un texto por otro en un YAML del workspace; corta si el texto no está. */
function edit(file, from, to) {
  const text = readFileSync(join(dir, file), 'utf8');
  if (!text.includes(from)) throw new Error(`${file} no tiene el texto esperado`);
  writeFileSync(join(dir, file), text.replace(from, to));
  console.log(`\n+ ${file} (editado a mano)`);
}

/** Escribe un YAML a mano dentro del workspace. */
function write(file, text) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  console.log(`\n+ ${file} (escrito a mano)`);
}

// ── Inventario ───────────────────────────────────────────────────────────────────────────────
// Antes del primer comando, el material entero pasado a renglones. Es la lista de control.
//
//   Redes      3, cada una con CIDR y zona; dos con VLAN y gateway; Respaldo sin VLAN (falta) y
//              sin gateway (a propósito: no se rutea); Respaldo es nueva
//   Equipos    6, todos con su red y su IP; bkp01 con tres interfaces, una sin IP (falta); bkp01
//              y nas01 son nuevos
//   Software   orquestador (bkp01), repositorio de copias (nas01), Historias clínicas (db01),
//              Portal de turnos (app01)
//   Personas   operador de infraestructura
//   Externos   sitio remoto, respaldo.example.com
//   Flujos     7: seis con protocolo y puerto (uno con el puerto por confirmar), un bloqueo de
//              protocolo (SSH), un flujo condicional (ventana), uno deshabilitado (fase 2) y una
//              denegación entre redes
//   Reglas     bkp01 no rutea; retención de 30 días
//   Falta      VLAN de Respaldo, IP de ens256, puerto del agente en app01
//
// El material trae equipos, redes y direcciones: el diagrama que esperan es el de despliegue.
// El contexto y los contenedores van igual, cortos, porque el despliegue se apoya en ellos.

// ── Workspace y contexto ─────────────────────────────────────────────────────────────────────
aegon('init', dir, '--name', 'Respaldo del datacenter');
aegon('add', 'actor', 'Operador de infraestructura', '--role', 'Administra las copias', '--view', 'contexto');
// "Se agrega una plataforma de respaldo": lo nuevo va con --status planned.
aegon('add', 'system', 'Plataforma de respaldo', '-d', 'Copia los servidores del datacenter', '--status', 'planned', '--view', 'contexto');
// Lo que ya existe queda sin marcar.
aegon('add', 'system', 'Historias clínicas', '--view', 'contexto');
aegon('add', 'system', 'Portal de turnos', '--view', 'contexto');
aegon('add', 'system', 'Sitio remoto de respaldo', '--external', '-d', 'Guarda la copia semanal fuera del datacenter', '--view', 'contexto');

// ── Contenedores ─────────────────────────────────────────────────────────────────────────────
write(
  `views/${L2}.yaml`,
  `id: ${L2}
name: Plataforma de respaldo · Contenedores
level: 2
scope: plataforma-de-respaldo
nodes:
  operador-de-infraestructura: { x: 0, y: 0 }
  historias-clinicas: { x: 0, y: 0 }
  portal-de-turnos: { x: 0, y: 0 }
  sitio-remoto-de-respaldo: { x: 0, y: 0 }
`,
);
aegon('add', 'container', 'Orquestador de respaldos', '--container-type', 'service', '--status', 'planned', '--view', L2);
// "Las copias se retienen 30 días": un dato del repositorio, sin campo propio, va en su descripción.
// Un volumen NFS no está en el catálogo de motores: se guarda igual, con un aviso que no es una falla.
aegon('add', 'store', 'Repositorio de copias', '--engine', 'Volumen NFS', '-d', 'Copias de los servidores, retenidas 30 días', '--status', 'planned', '--view', L2);

// Flujos 1, 2, 3 y 5: son de software, así que van entre el orquestador y lo que copia. Cada
// puerto va junto a su protocolo; el despliegue los muestra entre las instancias sin repetirlos.
// Flujo 1: el bloqueo de SSH es un dato, no una omisión: ssh:22=denied.
aegon('connect', 'orquestador-de-respaldos', 'historias-clinicas', '-l', 'Copia la base', '-p', 'tcp:9102,ssh:22=denied');
// Flujo 2: el puerto no está confirmado, así que no se copia el 9102 de db01: queda pendiente.
aegon('connect', 'orquestador-de-respaldos', 'portal-de-turnos', '-l', 'Copia los archivos', '-p', 'tcp', '--pending', 'Puerto del agente en app01 por confirmar');
aegon('connect', 'orquestador-de-respaldos', 'repositorio-de-copias', '-l', 'Escribe las copias', '-p', 'nfs:2049');
// Flujo 5: vale solo en una ventana, así que es condicional y lleva su condición.
aegon('connect', 'orquestador-de-respaldos', 'sitio-remoto-de-respaldo', '-l', 'Manda la copia semanal', '-p', 'sftp:22', '--policy', 'conditional', '--when', 'Solo los sábados de 02:00 a 05:00');
aegon('connect', 'operador-de-infraestructura', 'orquestador-de-respaldos', '-l', 'Administra las copias', '-p', 'https:9443');

// ── Despliegue de producción ─────────────────────────────────────────────────────────────────
appendFileSync(join(dir, 'aegon.yaml'), 'environments:\n  - { id: prod, name: Producción }\n');
console.log('\n+ aegon.yaml: environments (editado a mano)');
write(
  `views/${DEPLOY}.yaml`,
  `id: ${DEPLOY}
name: Plataforma de respaldo · Despliegue Producción
level: deployment
scope: plataforma-de-respaldo
environment: prod
nodes:
  operador-de-infraestructura: { x: 0, y: 0 }
`,
);
const prod = ['--view', DEPLOY, '--env', 'prod'];
aegon('add', 'node', 'Datacenter central', '--node-type', 'datacenter', '--provider', 'onprem', ...prod);

// Redes: el CIDR en --addresses, la VLAN en --vlan, la puerta de enlace en --gateway y la zona
// en --zone. Ninguno de esos datos va en el nombre ni en la descripción.
const red = ['--node-type', 'subnet', '--parent', 'datacenter-central', ...prod];
aegon('add', 'node', 'Red de servidores', '--addresses', '10.50.10.0/24', '--vlan', '210', '--gateway', '10.50.10.1', '--zone', 'Interna', ...red);
aegon('add', 'node', 'Red de gestión', '--addresses', '10.50.20.0/24', '--vlan', '220', '--gateway', '10.50.20.1', '--zone', 'Gestión', ...red);
// Respaldo: la VLAN falta (pendiente, no se inventa un número) y no tiene gateway a propósito.
aegon('add', 'node', 'Red de respaldo', '--addresses', '10.50.30.0/24', '--zone', 'Restringida', '--status', 'planned', '--pending', 'VLAN ID por asignar', ...red);

// bkp01 está en tres redes: un solo nodo con una interfaz por red. El gateway va solo en la
// interfaz por la que sale (Gestión). La que no tiene IP se escribe igual, y después se marca.
aegon(
  'add', 'node', 'bkp01', '-d', 'Servidor de respaldo', '--node-type', 'vm', '--size', '8 vCPU · 32 GB', '--status', 'planned', '--parent', 'datacenter-central',
  '--interface', 'ens192:red-de-servidores:10.50.10.40',
  '--interface', 'ens224:red-de-gestion:10.50.20.40:10.50.20.1',
  '--interface', 'ens256:red-de-respaldo',
  ...prod,
);
// Los demás equipos están en una sola red: van dentro de ella, con su IP en --addresses.
aegon('add', 'node', 'nas01', '-d', 'Cabina de almacenamiento', '--node-type', 'server', '--addresses', '10.50.30.10', '--status', 'planned', '--parent', 'red-de-respaldo', ...prod);
aegon('add', 'node', 'db01', '--node-type', 'server', '--addresses', '10.50.10.21', '--parent', 'red-de-servidores', ...prod);
aegon('add', 'node', 'app01', '--node-type', 'server', '--addresses', '10.50.10.22', '--parent', 'red-de-servidores', ...prod);
aegon('add', 'node', 'mon01', '-d', 'Servidor de monitoreo', '--node-type', 'server', '--addresses', '10.50.20.30', '--parent', 'red-de-gestion', ...prod);
aegon('add', 'infra', 'bastion01', '--infra-type', 'bastion', '--addresses', '10.50.20.5', '--parent', 'red-de-gestion', ...prod);
// El sitio remoto es de un tercero: un nodo externo con el host que da el material.
aegon('add', 'node', 'Sitio remoto', '--node-type', 'datacenter', '--external', '--addresses', 'respaldo.example.com', ...prod);

// Qué corre en cada equipo: instancias de lo que ya está modelado (el software no lleva IP).
aegon('add', 'instance', '--of', 'orquestador-de-respaldos', '--parent', 'bkp01', ...prod);
aegon('add', 'instance', '--of', 'repositorio-de-copias', '--parent', 'nas01', ...prod);
aegon('add', 'instance', '--of', 'historias-clinicas', '--parent', 'db01', ...prod);
aegon('add', 'instance', '--of', 'portal-de-turnos', '--parent', 'app01', ...prod);
aegon('add', 'instance', '--of', 'sitio-remoto-de-respaldo', '--parent', 'sitio-remoto', ...prod);

// Flujo 4: el camino de red del operador, equipo por equipo.
aegon('connect', 'operador-de-infraestructura', 'bastion01', '-l', 'Entra al bastión', '-p', 'ssh:22');
aegon('connect', 'bastion01', 'orquestador-de-respaldos-prod', '-l', 'Abre la consola', '-p', 'https:9443');
// Flujo 6: existe pero está apagado: se modela y se marca, no se omite.
aegon('connect', 'bkp01', 'mon01', '-l', 'Manda alertas', '-p', 'snmp:162', '--policy', 'disabled', '--when', 'Se habilita en la fase 2');
// Flujo 7: una denegación entre dos redes vale para todo lo que tienen adentro.
aegon('connect', 'red-de-servidores', 'red-de-respaldo', '-l', 'Sin tránsito', '--bidirectional', '--policy', 'denied');

// "ens256 en Respaldo: IP a asignar": el pendiente de una interfaz no tiene opción en la CLI, se
// escribe en el YAML del equipo. Después de tocar un YAML a mano va `validate`, antes de cualquier
// otro comando: un archivo que quedó inválido se omite y el siguiente comando que escribe lo borra.
edit('model/elements/bkp01.yaml', '    network: red-de-respaldo\n', '    network: red-de-respaldo\n    pending: [ IP por asignar ]\n');
aegon('validate');

// ── Orden y nota ─────────────────────────────────────────────────────────────────────────────
for (const view of ['contexto', L2, DEPLOY]) aegon('layout', view);
// "No rutea entre redes" no es un elemento ni una relación: va en una nota. Se deja suelta (sin
// --on) porque bkp01 tiene una instancia adentro y una nota anclada a él la taparía.
aegon('note', DEPLOY, '**bkp01 no rutea entre redes.** Está en las tres, sin forwarding ni NAT.', '--tone', 'danger');

// ── Compuerta ────────────────────────────────────────────────────────────────────────────────
aegon('validate', '--strict', '--info');
aegon('lint');

// ── Cobertura ────────────────────────────────────────────────────────────────────────────────
// Con la compuerta en verde se vuelve al inventario, renglón por renglón. Acá entró todo. Lo
// que va en la respuesta: los tres pendientes que lista `lint` (VLAN de Respaldo, IP de ens256,
// puerto del agente en app01) y lo que no salió del material sino del criterio de quien modeló
// (los nombres de los sistemas y que el repositorio de copias es un store).
console.log(`\nWorkspace listo en ${dir}`);
