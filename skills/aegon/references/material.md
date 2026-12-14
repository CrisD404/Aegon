# Del material al diagrama

Cómo pasar de lo que entrega la persona (un documento de diseño, una tabla de redes o de reglas de firewall, un correo, notas de una reunión) a un workspace que diga lo mismo, con sus datos. Los campos están en [modeling.md](modeling.md) y los comandos en [cli.md](cli.md). Un caso completo, del material a la compuerta: [examples/respaldo-datacenter.mjs](../examples/respaldo-datacenter.mjs).

## 1. Inventario

Leé el material entero antes de escribir nada: las tablas, las notas al pie y los "pendiente" también. Después pasalo a renglones, uno por dato, con las palabras de la fuente.

| Qué buscar | Qué anotar de cada uno |
|---|---|
| Personas y roles | Quién usa o administra qué |
| Sistemas y software | Nombre, si es propio o de un tercero, qué hace, tecnología si la dice |
| Equipos (servidores, VMs, appliances, dispositivos) | Nombre o hostname, tipo, tamaño, en qué red está, qué corre |
| Redes | Nombre, CIDR, VLAN, puerta de enlace, zona de confianza |
| Direcciones | Cada IP, host o URL, y de qué equipo o interfaz es |
| Flujos | Quién inicia, hacia quién, para qué, protocolo y puerto |
| Restricciones | Bloqueos, "solo si…", "deshabilitado", "sin salida a…", "no rutea" |
| Estado | Qué es nuevo, qué ya existe, qué se modifica, qué se da de baja |
| Ambientes | Producción, QA… y qué cambia entre ellos |
| Lo que falta | "A definir", "por confirmar", celdas vacías, y lo que el diagrama necesita y el material no trae |

- Cada fila de una tabla de reglas o de flujos es un flujo. No las resumas en "se comunican".
- Contá: si el material trae 12 flujos y 7 equipos, el inventario tiene 12 y 7.
- Copiá los valores tal cual (`10.50.20.40`, `TCP 9102`): así los vas a buscar en el control de cobertura.
- El inventario es tu lista de control. No se entrega, salvo que lo pidan.

## 2. A qué campo va cada dato

| Dato | Campo | Con la CLI |
|---|---|---|
| IP, host o URL de un equipo | `addresses` | `--addresses 10.50.10.21` |
| CIDR de una red | `addresses` del nodo `network` o `subnet` | `--addresses 10.50.10.0/24` |
| VLAN | `node.vlan` | `--vlan 210` |
| Puerta de enlace de una red | `node.gateway` | `--gateway 10.50.10.1` |
| Equipo en más de una red | Una entrada de `interfaces` por red | `--interface ens192:red-de-servidores:10.50.10.40` (la IP y el gateway son opcionales) |
| Zona de confianza de una red | `zone` | `--zone Restringida` |
| Tamaño de un equipo · cuántos iguales hay | `node.size` · `node.instances` | `--size "8 vCPU · 32 GB"` · `--instances 40` |
| Qué corre en un equipo | Una `instance` dentro del nodo | `add instance --of <id> --parent <nodo>` |
| Réplicas | `instance.replicas` | `--replicas 3` |
| Protocolo y puerto de un flujo | `protocols`, cada uno con sus puertos | `-p tcp:9102,ldap:389/636` |
| Para qué es el flujo | `label` | `-l "Copia la base"` |
| Lo que vuelve en el otro sentido | `direction: bidirectional` y `back` | `--back-label`, `--back-protocols` |
| Bloqueo | `policy: denied`, en la relación o en un protocolo | `--policy denied` · `-p ssh:22=denied` |
| Apagado | `policy: disabled` | `--policy disabled --when "Se habilita en la fase 2"` |
| Vale solo bajo una condición | `policy: conditional` con `when` | `--policy conditional --when "Solo los sábados de 02:00 a 05:00"` |
| Puede abrirse o no | `policy: optional` | `--policy optional` |
| No se sabe o está por definir | `pending`, en el elemento, la relación o la interfaz | `--pending "VLAN ID por asignar"` (en una interfaz, en el YAML) |
| Nuevo · se modifica · se da de baja | `status` | `--status planned` · `changing` · `deprecated` |
| Es de un tercero | `scope: external` | `--external` |
| Tecnología · motor · broker | `technology` · `store.engine` · `bus.broker` | `-t` · `--engine` · `--broker` |
| Criticidad · responsable | `risk` · `owner` | `--risk high` · `--owner "Equipo de redes"` |
| Restricción o decisión que no es elemento ni relación | Nota del lienzo | `note <lienzo> "…" --tone danger` |
| Un dato de un elemento que no tiene campo | `description` si es corto y tiene que verse; si no, `properties` (en el YAML) | `-d "Copias retenidas 30 días"` |

Lo que separa un diagrama con detalle de uno genérico:

- **El dato va en su campo, no en el nombre ni en la descripción.** Una red se llama `Red de servidores` y lleva `--vlan 210 --addresses 10.50.10.0/24`; no se llama "VLAN 210 Servidores (10.50.10.0/24)".
- **Un bloqueo es un dato.** Se modela como `denied`. Si lo omitís o lo contás en una nota, desaparece del diagrama.
- **Lo apagado también existe.** Se modela y se marca `disabled`.
- **La etiqueta dice para qué es el flujo**, con el verbo de la fuente ("Copia la base"). "Usa" o "Se conecta" no dicen nada.
- **Los nombres son los de la fuente.** Si el material dice `bkp01`, el nodo se llama `bkp01`.
- **Un elemento por cosa nombrada.** No juntes tres servidores en "Servidores", ni dejes en la etiqueta de una flecha algo que el material nombra como parte del sistema (si se usa "desde la web y desde el celular", hay una web y una app).

## 3. Qué diagrama pide el material

| El material trae | Se modela |
|---|---|
| Personas, sistemas y con quién hablan | Contexto (siempre) |
| Aplicaciones, APIs, bases o colas de un sistema | Contenedores de ese sistema |
| Equipos, redes, VLAN, IPs, zonas, reglas de firewall | **Despliegue** del ambiente, aunque no lo pidan con ese nombre |
| "Qué pasa cuando…", una secuencia de pasos | Un flujo |

En un despliegue, el software y la red se modelan por separado:

- Lo que corre en un equipo es un sistema o un contenedor, desplegado como instancia dentro del nodo. Por eso el contexto (y los contenedores del sistema en foco) van primero, aunque sean cortos.
- Los flujos de software (quién llama a quién, con protocolo y puerto) van entre contenedores o sistemas; el lienzo de despliegue los muestra solos entre las instancias.
- El camino de red (un bastión, un firewall, una denegación entre dos redes, lo que un equipo le manda a otro) va entre nodos e infraestructura.
- Si el material no dice qué corre en un equipo, no inventes el software: el equipo es un nodo con su dirección y sus flujos van de nodo a nodo.

## 4. Lo que el material no dice

Hay tres salidas, y rellenar no es ninguna:

1. **Marcarlo como pendiente** (`pending`), cuando el dato es de algo que el material nombra o usa: la VLAN de una red, la IP de una interfaz, el puerto o el protocolo de un flujo, la tecnología de un contenedor. El elemento o la relación se modela igual, sin el dato, y el texto dice qué falta: "VLAN ID por asignar". Vale también para el otro extremo de algo que el material dice que pasa: si el sistema "manda un mail" o "se entra con el usuario de la empresa", del otro lado hay un sistema aunque no tenga nombre. Va con un nombre neutro ("Servicio de correo") y su pendiente ("Confirmar qué servicio es").
2. **Preguntar**, cuando sin la respuesta no se sabe qué dibujar: qué sistema está en foco, qué ambiente, si dos nombres son la misma cosa. Hasta tres preguntas, juntas, antes de empezar. Si no hay a quién preguntar o te pidieron avanzar, elegí la lectura más conservadora, seguí y dejá las preguntas en la respuesta.
3. **Dejarlo afuera y decirlo**, cuando el material ni lo nombra ni dice que se usa: una base de datos, un balanceador, un firewall, una caché. No se modela por las dudas.

Lo que nunca va al workspace:

- Una IP, un host o un puerto de ejemplo.
- El puerto habitual de un protocolo que el material nombra sin puerto: si dice "LDAP", es `-p ldap`, no `ldap:389`.
- Una tecnología, un motor de base o una versión que suponés.
- Un número de VLAN o una dirección que "sigue la serie".
- Los identificadores de un modelado de amenazas (flujos, reglas, amenazas, controles): viven en ese documento. Quedan afuera, y se dice.

Con material escaso el diagrama es chico, y está bien: tres elementos ciertos con cinco pendientes dicen más que quince elementos supuestos.

## 5. Control de cobertura

Con la compuerta en verde, volvé al inventario y recorrelo renglón por renglón.

- **Cada valor literal** (IP, puerto, VLAN, host) aparece en el workspace. Buscalo: `grep -rn "10.50.20.40" <carpeta>/model`. Para leer el modelo entero, `export json`.
- **Cada flujo del material** es una relación, o un protocolo dentro de una, con su sentido, su etiqueta, sus puertos y su política.
- **Cada "falta definir"** es un `pending`. `lint` los lista todos: compará esa lista con la del inventario.
- **Cada cosa nueva o que cambia** tiene su `status`.
- **Y al revés:** cada elemento, relación, dirección y puerto del workspace sale del material. Lo que pusiste por criterio propio (un nombre, un actor obvio, un agrupamiento) va en la respuesta; lo que no podés justificar, se saca.

Si la fuente se contradice (una IP fuera del CIDR de su red, dos puertos para el mismo flujo), no elijas en silencio: modelá lo que dice y contalo.

En la respuesta, la cobertura son pocas líneas:

- qué datos quedaron afuera y por qué (no tienen campo, estaban fuera del alcance, se contradecían);
- los pendientes, copiados de `lint`;
- lo que supusiste;
- las preguntas que quedaron abiertas.
