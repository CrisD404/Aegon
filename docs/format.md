# Formato Aegon v2

Un workspace de Aegon es una carpeta (normalmente un repo git) con un archivo YAML por entidad.
Está pensado para revisarse en un diff, mergearse sin conflictos innecesarios y editarse a mano o
con un agente de IA.

```
mi-arquitectura/
├─ aegon.yaml                  # manifiesto (schema: 2)
├─ AGENTS.md                   # guía del formato para agentes (Aegon la genera si no existe)
├─ model/
│  ├─ elements/<id>.yaml       # actor | system | container | component | store | bus | group | node | infra | instance
│  └─ relations/<id>.yaml
├─ views/<id>.yaml             # lienzos: nivel, scope, posiciones y estilo de relaciones
├─ flows/<id>.yaml             # flujos: pasos que se reproducen como presentación
├─ comments/<id>.yaml          # comentarios sobre los lienzos
├─ attachments/                # archivos que Aegon conserva sin interpretar
└─ .aegon/                     # estado local (en .gitignore)
```

Los JSON Schema de cada archivo están en [`docs/schema/`](schema/) (`pnpm gen:schema` los regenera
desde los esquemas zod de `@aegon/core`).

## Principios

- **Modelo único, muchos lienzos.** Los elementos y relaciones existen una sola vez; un lienzo solo
  los ubica. El mismo elemento puede aparecer en varios lienzos.
- **IDs legibles e inmutables.** Se generan del nombre (`Pagos API` → `pagos-api`, `pagos-api-2` si
  ya existe). Renombrar cambia `name`, nunca el `id` ni el nombre del archivo.
- **Jerarquía explícita.** `parent` indica a qué sistema pertenece un container (o a qué container
  un componente). Los grupos (cloud, red, on-prem) son elementos y la membresía va en `groups`.
- **Sin ruido.** No hay `createdAt`/`updatedAt` (git ya guarda la historia), los campos con valor
  por defecto se omiten y las claves siempre salen en el mismo orden.
- **Nada se pierde.** Lo que Aegon no modela todavía va en `extensions` (por ejemplo datos de
  otras herramientas) y los archivos que no reconoce, como `attachments/`, se conservan tal cual.

## Elementos

| `kind` | Nivel | `parent` | Campos propios |
|---|---|---|---|
| `actor` | 1–3 | — | `role` |
| `system` | 1 | — | `technology`, `risk` |
| `container` | 2 | `system` | `containerType`, `technology`, `risk` |
| `component` | 3 | `container` | `technology`, `risk` |
| `store` | 1–3 | `system` o `container` | `store: { engine, customEngine, customIcon, type, version, managed }` |
| `bus` | 1–3 | `system` | `bus: { broker, customBroker, customIcon, type, topics }` |
| `group` | 1–3 | `group` | `group: { provider, region, account, cidr }` |
| `node` | despliegue | `node` | `node: { type, provider, region, account, size, instances }`, `technology`, `addresses`, `resource`, `risk` |
| `infra` | despliegue | `node` | `infra: { type }`, `technology`, `addresses`, `resource`, `risk` |
| `instance` | despliegue | `node` | `instance: { of, replicas }`, `addresses`, `resource` |

Campos comunes: `name`, `description`, `docs` (Markdown), `groups`, `scope` (`internal` por
defecto, `external`), `status`, `pending`, `threats`, `controls`, `tags`, `owner`, `links`,
`properties`, `extensions`. `risk` aplica a todo menos actores y grupos; `zone`, a nodos y grupos.

**Datos pendientes.** `pending` es la lista de datos que todavía no están definidos, cada uno en una
frase: `pending: [ VLAN ID por confirmar, Dueño de la red ]`. Lo llevan los elementos, las
relaciones y las interfaces de red. Lo que no se sabe **se marca, no se inventa**: el lienzo lo
muestra en ámbar con un reloj (en la tarjeta o el marco, en el puerto de la interfaz o en la
etiqueta de la flecha), la exportación lo explica en la leyenda, y el panel Salud, `aegon lint` y
`analyze` listan todos los pendientes del modelo. No es un aviso ni un error: al definir el dato,
se quita el texto.

**Trazabilidad con un modelado de amenazas.** Para leer el diagrama contra un modelado de amenazas,
los elementos y las relaciones registran las amenazas que les caen y los controles que aplican:

```yaml
# model/elements/sonda-monitoreo.yaml
threats:                     # amenazas que caen sobre este elemento
  - id: T-07
    title: Movimiento lateral entre redes a través de la sonda
    severity: high           # low | medium | high | critical (opcional)
    controls: [ C-02, C-05 ] # los controles que la mitigan, por ID
controls:                    # controles que se aplican acá
  - id: C-02
    title: Sin ruteo entre interfaces
```

- `threats` y `controls` van en cualquier elemento y en cualquier relación. Un control se declara
  donde se aplica y la amenaza lo nombra por su ID, esté donde esté: los IDs de los controles valen
  para todo el modelo, y el mismo control puede aplicarse en varios lugares.
- `zone` (en `node` y `group`) es la zona de confianza de una red, una subred o un grupo:
  `zone: Restringida`. Se ve en el título del marco.
- Los identificadores de un flujo (`refs`) están en [Relaciones](#relaciones).

El lienzo muestra un escudo con la cantidad de amenazas (en la tarjeta, en el título del marco o en
la etiqueta de la flecha): rojo si una amenaza alta o crítica no tiene ningún control, y verde, con
la cantidad de controles, donde solo se aplican controles. El detalle se lee y se edita en el
inspector (Seguridad en un elemento, Trazabilidad en una relación) y la exportación explica las
marcas en la leyenda. `aegon lint` y `analyze` listan todas las amenazas, con dónde cae cada una y
sus controles. No reemplaza al documento de modelado de amenazas: es el índice que lo une con el
diagrama.

`status` dice qué pasa con el elemento (o la relación) y es lo que el lienzo pinta como nuevo o
modificado:

| `status` | Qué significa | En el lienzo |
| --- | --- | --- |
| `live` (por defecto) | Ya existe y no cambia | Sin marca |
| `planned` | Nuevo: todavía no existe | Verde, etiqueta «Nuevo» |
| `changing` | Ya existe y se modifica | Ámbar, etiqueta «Se modifica» |
| `deprecated` | Existe y se da de baja | Rojo, etiqueta «Baja» |
| `retired` | Ya no está | Gris, nombre tachado |

Lo que no tiene `status` lo toma de su contexto: lo que está dentro (`parent`) de algo `planned`,
`deprecated` o `retired` se ve igual; una instancia se ve como lo que despliega; y una relación
toma el estado de un extremo que todavía no existe o deja de existir. `changing` no se hereda:
cambia el servidor, no lo que corre adentro. Marcar el elemento lo saca de esa regla.

Cada cosa con su catálogo: `technology` (lenguajes, frameworks, plataformas) solo existe en
`system`, `container` y `component`; una base de datos se describe por su **motor**
(`store.engine`: postgresql, mongodb, redis…), un bus de mensajería por su **broker**
(`bus.broker`: kafka, rabbitmq, sqs, pubsub…) y una relación por sus **protocolos**.

```yaml
# model/elements/eventos-pagos.yaml
id: eventos-pagos
kind: bus
name: Eventos de pagos
parent: payments
bus:
  broker: kafka
  type: stream          # queue | topic | stream | event-bus
  topics: [ pagos.autorizados, pagos.rechazados ]
```

```yaml
# model/elements/payments-db.yaml
id: payments-db
kind: store
name: Payments DB
description: Transacciones y conciliaciones
parent: payments
groups: [ aws-us-east-1 ]
risk: medium
store:
  engine: postgresql
  type: relational
  version: "16"
  managed: aws-rds
tags: [ pci ]
```

## Relaciones

```yaml
# model/relations/payments-api--payments-db.yaml
id: payments-api--payments-db
from: payments-api
to: payments-db
label: Lee y escribe transacciones
protocols: [ jdbc ]
```

- **Una relación por par de elementos** (regla de C4). Si la comunicación va en ambos sentidos se
  usa `direction: bidirectional`; Aegon rechaza una segunda relación entre el mismo par y, si se
  conecta en sentido contrario, convierte la existente en bidireccional.
- `protocols` usa los IDs del catálogo, agrupados así: web y APIs (`https`, `rest`, `grpc`,
  `graphql`, `websocket`, `sse`, `soap`, `webhook`), mensajería (`kafka`, `amqp`, `jms`, `mqtt`,
  `nats`, `pulsar`, `stomp`), acceso a datos (`jdbc`, `sql`, `odbc`, `mongodb-wire`, `resp`, `cql`,
  `bolt`, `s3-api`, `search-api`, `dynamodb-api`), archivos (`sftp`, `ftps`, `smb`, `nfs`),
  identidad (`oauth2`, `oidc`, `saml`, `ldap`, `ldaps`, `kerberos`), correo (`smtp`, `imap`) y red (`tcp`,
  `udp`, `ssh`, `dns`, `vpn`). La app sugiere primero los que encajan con el destino (JDBC hacia
  PostgreSQL, Kafka hacia un bus Kafka, HTTPS/REST hacia una API).
- **Cada protocolo con sus puertos.** Una entrada de `protocols` es el ID (`https`) o, para decir
  por qué puertos de destino va, el ID con sus `ports`. Así una relación con varios servicios no
  mezcla nada:

  ```yaml
  protocols:
    - id: dns
      ports: [ 53 ]
    - id: ldap
      ports: [ 389, 636 ]
    - https          # sin puerto
  ```

  La flecha muestra un renglón por cada uno (`[DNS :53]`, `[LDAP :389, :636]`) y los que no tienen
  puerto van juntos (`[REST/JSON, HTTPS]`).
- **Identificadores visibles (`refs`).** Los IDs con los que el flujo se conoce fuera del diagrama:
  el del flujo en el modelado de amenazas, la regla del firewall, el ticket del cambio. Van en la
  relación o, si son de un solo protocolo, en ese protocolo:

  ```yaml
  from: equipo-redes
  to: fw-perimetral
  refs: [ F-01 ]
  label: Administra la sonda
  protocols:
    - id: https
      ports: [ 8443 ]
      refs: [ FW-0142 ]    # la regla que abre este puerto
  ```

  La flecha los muestra como chips delante de la etiqueta (`F-01`) y al lado del renglón de su
  protocolo (`[HTTPS :8443] FW-0142`); los formatos de texto, como `F-01: Administra la sonda` y
  `HTTPS :8443 (FW-0142)`. Cada uno es un texto corto (hasta 40 caracteres), sin formato fijo. Una
  relación también lleva `threats` y `controls`, como un elemento.
- En una relación bidireccional, `protocols` y `label` son los de la **ida** (de `from` hacia `to`) y
  el bloque `back` lleva los de la **vuelta** (de `to` hacia `from`), con los puertos por los que
  escucha `from`:

  ```yaml
  from: servidor-de-archivos
  to: controlador-de-dominio
  label: Autentica
  protocols:
    - id: ldap
      ports: [ 389 ]
  direction: bidirectional
  back:
    label: Replica perfiles
    protocols:
      - id: smb
        ports: [ 445 ]
  ```

  El lienzo dibuja una sola línea con doble punta y una etiqueta por sentido, cada una cerca de la
  punta a la que apunta y con una flechita que dice hacia dónde va (si la flecha es corta, van
  apiladas). `back` solo cuenta con `direction: bidirectional`.
- **Política de un flujo.** `policy` dice si el tráfico está abierto: `allowed` (por defecto, no se
  escribe), `optional` (puede abrirse o no), `disabled` (existe pero está apagado), `conditional`
  (vale solo si se cumple `when`) o `denied` (tiene que estar bloqueado). `when` es un texto libre:
  la condición de un flujo condicional, o el motivo de los demás. Va en la relación o en un
  protocolo; el protocolo que no dice nada sigue a su relación:

  ```yaml
  # model/relations/sonda-monitoreo--cajeros.yaml
  label: Consulta el estado
  protocols:
    - id: snmp
      ports: [ 161 ]
    - id: ssh
      ports: [ 22 ]
      policy: denied        # SNMP pasa, SSH no
  ```

  ```yaml
  # model/relations/vlan-cajeros--vlan-sucursales.yaml: una denegación entera
  from: vlan-cajeros
  to: vlan-sucursales
  label: Sin tránsito
  direction: bidirectional
  policy: denied
  ```

  ```yaml
  policy: conditional
  when: Solo con un cambio aprobado
  ```

  La flecha se dibuja como su protocolo más abierto: denegada va en rojo, cortada y termina en ⊘ en
  vez de punta; deshabilitada, gris y apagada; opcional, fina y punteada; condicional, normal con
  la condición en cursiva. El protocolo que no sigue a su flecha lo dice en su renglón
  (`⊘ [SSH :22]`, `[Syslog :514] deshabilitado`). La leyenda del lienzo y la de la exportación
  suman las que aparecen. Lo denegado y lo deshabilitado **no es una dependencia**: no cuenta para
  los ciclos, el riesgo concentrado, el simulador de carga ni el aviso de tráfico sin cifrar. Una
  denegación entre dos redes (o dos nodos cualesquiera) vale para todo lo que tienen adentro.
- `ports` son los puertos de destino **sin protocolo asignado** (`ports: [ 8080 ]`). Si la relación
  tiene un solo protocolo son suyos (`[HTTPS :443, :80]`); con varios, cada puerto se muestra con el
  protocolo que lo usa habitualmente (53 con `dns`, 123 con `ntp`) y lo que no se puede asignar
  queda aparte. Los protocolos de red incluyen también `bgp`, `ntp`, `dhcp`, `rdp`, `icmp`, `snmp`,
  `syslog` y `tds` (SQL Server).
- `direction` es `outgoing` por defecto. Conviene conectar los elementos más específicos: en los
  niveles superiores Aegon dibuja la relación **implícita** entre los ancestros que sí están en el
  lienzo (punteada, una sola por par).

## Lienzos

```yaml
# views/payments-containers.yaml
id: payments-containers
name: Payments · Contenedores
level: 2            # 1 contexto · 2 contenedores · 3 componentes
scope: payments     # el system (L2) o container (L3) que se "abre"
nodes:              # esquina superior izquierda, en coordenadas absolutas del lienzo
  payments-api: { x: 0, y: 0 }
  payments-db: { x: 320, y: 0, w: 224, h: 120 }
edges:              # solo las relaciones con estilo distinto del default
  payments-api--payments-db: { shape: step }
  # points: recorrido acomodado a mano; la flecha pasa por esos puntos (coordenadas del lienzo)
  payments-api--ledger: { points: [ { x: 280, y: 180 }, { x: 520, y: 180 } ] }
  # from / to: punta fija en un lado del origen o del destino (top, right, bottom, left);
  # `at` es la posición sobre ese lado, de 0 a 1 (sin `at`, al medio)
  payments-api--bus: { from: { side: bottom }, to: { side: left, at: 0.25 } }
  # labelAt: etiqueta movida a mano, a qué altura del trazo va (0 = origen, 1 = destino);
  # backLabelAt: lo mismo para la etiqueta de la vuelta de una relación bidireccional
  payments-api--gateway: { labelAt: 0.25 }
notes:              # textos a la vista en el diagrama, que también salen en la exportación
  sin-salida: { element: payments-db, x: 240, y: 0, tone: warn, text: Sin salida a Internet }
expanded: [ payments-api ]   # abiertos en el lugar: un marco con sus hijos adentro
```

**Flechas y títulos de los marcos.** Una flecha que entra por arriba a un marco (un nodo, un grupo)
no pasa por encima de su título: el lienzo la dobla sola para que entre al costado. No se guarda
nada en el archivo, y vale mientras la flecha no tenga recorrido a mano ni puntas fijas (`points`,
`from`, `to`): la que se acomodó a mano queda como se la dejó.

**Notas.** Una nota es un recuadro de texto que el lienzo muestra siempre y que sale en el PNG y el
PDF: para lo que el diagrama tiene que decir y no es un elemento ni una relación ("Sin ruteo entre
redes", "Pendiente de definir con Redes"). A diferencia de un [comentario](#comentarios), que es una
conversación de revisión y no se exporta, la nota es parte del diagrama.

| Campo | |
|---|---|
| `text` | El texto. Admite `**negrita**`, `código`, listas con `-` y saltos de línea |
| `x`, `y` | Esquina superior izquierda. Con `element`, relativa a la esquina de ese elemento |
| `element` | Opcional: el elemento del que habla, que tiene que estar en `nodes`. La nota se mueve con él. Dentro de un marco (un nodo, un grupo, algo abierto) va adentro; junto a otro elemento, una línea punteada los une |
| `w` | Opcional: ancho en px (220 por defecto). El alto lo da el texto |
| `tone` | Opcional: `neutral` (gris, por defecto), `accent` (azul), `ok` (verde), `warn` (ámbar), `danger` (rojo) o `violet` |

Si el elemento de una nota sale del lienzo o se borra, la nota queda suelta en el mismo lugar. Las
exportaciones de texto la llevan como un recuadro aparte (Mermaid) o una nota (C4-PlantUML).

**Varios niveles en un lienzo.** El nivel no limita lo que un lienzo muestra: `level` dice de dónde
parte (y, en L2 y L3, qué elemento es su marco). `expanded` lista los sistemas o contenedores que
el lienzo muestra **abiertos en el lugar**: se dibujan como un marco y sus hijos, que también
están en `nodes`, quedan adentro. Así un lienzo de contexto puede mostrar los contenedores de un
sistema y los componentes de uno de ellos, todo a la vez.

Al cerrar un elemento, lo que contenía sale de `nodes` y su disposición se guarda en `folded`
(por elemento cerrado, relativa a su esquina) para reabrirlo como estaba:

```yaml
folded:
  payments:
    payments-api: { x: 40, y: 64 }
    payments-db: { x: 360, y: 64 }
```

## Despliegue

Un lienzo `level: deployment` muestra dónde corre el software en **un ambiente**
(`environment`, un ID de `environments` del manifiesto) y, opcionalmente, de un sistema (`scope`).
Es el diagrama de despliegue de C4:

- **Nodos** (`kind: node`): lo que aloja software. Su marco muestra el nombre, el tipo, sus
  direcciones y, si tiene, la `description` (hasta dos renglones).
- **Datos de una red.** En un nodo `network` o `subnet`, el CIDR va en `addresses` y `node` lleva
  `vlan` (el ID de la VLAN, de 1 a 4094) y `gateway` (su puerta de enlace por defecto):
  `node: { type: subnet, vlan: 110, gateway: 10.50.10.1 }`. El marco dice `Subred · VLAN 110` y
  `10.50.10.0/24 · gw 10.50.10.1`. `node.type` es `datacenter`, `cloud` (nube o
  cuenta), `region`, `zone`, `network` (VPC/VNet), `subnet`, `cluster`, `namespace`, `server`, `vm`,
  `runtime`, `device` u `other`. Se anidan con `parent` y se dibujan como marcos.
- **Infraestructura** (`kind: infra`): por donde pasa el tráfico. `infra.type` es `firewall`,
  `load-balancer`, `dns`, `gateway` (el de red: puerta de enlace, internet o transit gateway),
  `api-gateway`, `ingress`, `egress`, `nat`, `vpn`, `link` (enlace dedicado), `security-group`,
  `waf`, `cdn`, `proxy`, `router`, `bastion` (bastión o jump host), `pam` (gestión de accesos
  privilegiados) u `other`.
- **Instancias** (`kind: instance`): un container, store, bus o system desplegado en un nodo
  (`instance.of`), con `replicas`. En el lienzo toman el color y el ícono de lo que despliegan.
- `addresses` (IPs, CIDRs, hosts, URLs) y `resource` (`vpc-…`, `i-…`, un ARN) se muestran en los
  nodos. `environments` dice en qué ambientes existe cada uno (sin el campo: en todos).

Quién lleva la dirección: el **equipo** (un servidor, una VM) es un nodo con `addresses`; el
**software** que corre en él es una instancia, que puede tener las suyas (un puerto, un nombre de
servicio). Un `system` ubicado directo en un lienzo de despliegue es válido (un SaaS de un tercero)
pero no lleva dirección ni réplicas: la app ofrece convertirlo en nodo o en instancia, y crea el
software nuevo ya desplegado (el elemento lógico más su instancia en el ambiente del lienzo).

```yaml
# views/home-banking-despliegue-qa.yaml
id: home-banking-despliegue-qa
name: Home Banking · Despliegue QA
level: deployment
scope: home-banking
environment: qa
nodes:
  aws: { x: 1800, y: 180, w: 1320, h: 662 }
  vpc-qa: { x: 2240, y: 244, w: 840, h: 558 }
  alb-qa: { x: 2280, y: 308 }
  web-monitoreo-qa: { x: 2740, y: 436 }
```

**Equipos en varias redes.** Un elemento tiene un solo `parent`, pero una VM, un servidor o un
firewall puede estar conectado a varias redes. Cada conexión es una entrada de `interfaces` (en
`node` e `infra`):

```yaml
# model/elements/sonda-monitoreo.yaml
id: sonda-monitoreo
kind: node
name: Sonda de monitoreo
parent: dc-central
node:
  type: vm
interfaces:
  - name: eth0
    network: vlan-gestion
    address: 10.50.10.5
    gateway: 10.50.10.1
  - name: eth1
    network: vlan-cajeros
    address: 10.50.20.5
```

- `name` es el de la interfaz (`eth0`, `ens192`, `port1`) y `network`, el nodo red o subred al que
  está conectada. `address` es su IP en esa red.
- `gateway` va solo en la interfaz por la que el equipo sale a otras redes. Sin él, esa interfaz
  solo ve su red (tráfico lateral). Si es la puerta de enlace de la red (`node.gateway`) y la red
  está en el lienzo, el puerto dice solo `→ gw`: la dirección ya está en el marco de la red.
- `pending` marca lo que falta de la interfaz (`pending: [ IP por asignar ]`): el puerto lo muestra
  en ámbar en lugar del dato.
- En el lienzo cada interfaz es un **puerto**: una píldora con su nombre y su IP enchufada al borde
  del marco de la red, del lado del equipo, y un cable fino hasta él. No es una relación: no lleva
  punta ni protocolo. Si el equipo ya está dentro de esa red, o la red no está en el lienzo, el
  puerto va sobre el borde del propio equipo.
- Una flecha hacia el equipo termina en el puerto de la red que comparte con el otro extremo; si
  no comparten ninguna, en el de la interfaz que tiene `gateway`. Cuando no hay una sola
  respuesta, llega al equipo.
- Lo que corre dentro del equipo (una instancia en una VM) sale por las interfaces del equipo: sus
  flechas también terminan en esos puertos, sin mover la relación al equipo. Si dos flechas van
  por el mismo puerto hacia el mismo destino, se dibujan en paralelo.
- Al eliminar una red, las interfaces que estaban en ella se quitan. Al copiar un despliegue a otro
  ambiente, las interfaces siguen a la copia de su red, sin IP ni puerta de enlace.

**Relaciones en el despliegue.** Las relaciones entre contenedores no se repiten: Aegon las
proyecta solas sobre las instancias del lienzo. Si el lienzo ya muestra un **camino de red**
explícito entre dos instancias (actor → firewall → balanceador → instancia), la proyección se
omite, porque el camino ya la cuenta. Los tramos de red (relaciones con nodos, infraestructura o
instancias) se dibujan en azul punteado y pueden llegar a un nodo, por ejemplo un enlace que
entra a una VPC.

**Armar un despliegue sin partir de cero.** En el modo Desplegar de la app:

- **Copiar a otro ambiente** duplica lo propio del ambiente de origen (los nodos, la
  infraestructura y las instancias con `environments: [origen]`) para el ambiente nuevo, con la
  misma disposición y los IDs del ambiente nuevo (`vpc-prod` → `vpc-qa`). Lo que vale para todos
  los ambientes se comparte. No se copian `addresses`, `resource` ni `node.account`, que son de
  cada ambiente; las réplicas salen de `finops.costs.<ambiente>.replicas` si están cargadas.
- **Desplegar todo** crea una instancia de cada contenedor, base y bus que vale para ese ambiente y
  todavía no tiene ninguna, dentro del nodo elegido o de un nodo nuevo (`node.type: other`) que
  después se renombra y se tipa.
- **Comparar** muestra las réplicas de cada parte en cada ambiente que tiene despliegue.

## Datos del documento

`aegon.yaml` guarda también lo que identifica al documento cuando se comparte: `code` (por
ejemplo `ARQ-1024`), `version`, `date` (AAAA-MM-DD), `architect` (autor) y `organization`
(unidad). Aparecen en el **cartel** de las exportaciones a PNG y PDF, junto con el lienzo, su
nivel, el ambiente y el sistema.

## Reglas que valida Aegon

- `parent`, `groups`, `from`, `to`, `scope` y las claves de `nodes` apuntan a elementos existentes.
- Padres válidos según la tabla; sin ciclos.
- Los grupos no tienen relaciones y no puede haber dos relaciones entre el mismo par.
- Un lienzo L2 abre un `system` y uno L3 un `container`. Un lienzo C4 acepta cualquier elemento
  del modelo lógico; los nodos, la infraestructura y las instancias van solo en los de despliegue.
- Un lienzo de despliegue necesita un `environment` del workspace y solo ubica lo que vale para
  ese ambiente; una instancia despliega un container, store, bus o system existente.
- Avisos:
  - Con `strictC4: true` en `aegon.yaml`, un elemento que no es del nivel de su lienzo (un
    componente en un lienzo de contexto). Apagado por defecto.
  - Containers o componentes sin padre, e instancias fuera de un nodo.
  - Elementos que valen en ambientes donde su nodo no existe.
  - Interfaces de red: una IP o una puerta de enlace fuera del CIDR de su red, más de una interfaz
    con puerta de enlace, dos con el mismo nombre, o una red que no existe en los ambientes del
    equipo. Una interfaz en una red que no existe o que no es un nodo es un error.
  - Datos de una red: una puerta de enlace (`node.gateway`) fuera del CIDR de la red
    (`network-gateway-outside`).
  - Política de los flujos: un flujo abierto entre dos cosas que están dentro de dos redes (o
    nodos) cuyo tránsito está denegado, para todo o para ese protocolo o puerto
    (`denied-transit`), y un flujo `conditional` que no dice cuándo vale (`conditional-without-when`).
    Un equipo con una interfaz en la red del otro extremo le habla por esa interfaz: es tráfico
    de esa red, no tránsito desde la red de la que cuelga, y no se avisa.
  - Una nota anclada a un elemento que su lienzo no ubica (`note-anchor-missing`).
  - Amenazas: una que nombra un control que nadie declara (`threat-control-missing`) y una alta o
    crítica sin ningún control (`threat-uncontrolled`).
  - Elementos que no están en ningún lienzo.
- `aegon lint` y `analyze` suman:
  - Los datos pendientes (`pending`) de elementos, interfaces y relaciones, en una lista aparte.
    No cuentan como avisos.
  - Las amenazas del modelo (`threats`), con dónde cae cada una y sus controles, en otra lista.
  - Tráfico sin cifrar (HTTP o puerto 80).
  - Contenedores sin instancia en un ambiente que tiene lienzo de despliegue.
  - Réplica única: algo propio de riesgo alto o crítico que en producción corre con una sola
    réplica, en un nodo que tampoco está repetido. El ambiente productivo se reconoce por su ID o
    nombre ("prod", "Producción"); si ninguno lo dice, es el último de la lista.

Un archivo con YAML inválido o que no cumple el esquema se reporta (con su ruta) y se omite: el
resto del workspace abre igual.

## Ambientes y costos (FinOps)

Los ambientes y la configuración de costos viven en el manifiesto. El orden de `environments` es el
de la interfaz y el de los costos en cada archivo:

```yaml
# aegon.yaml
environments:
  - { id: dev, name: Desarrollo }
  - { id: qa, name: QA }
  - { id: prod, name: Producción }
finops:
  currency: USD                    # ISO 4217; por defecto USD
  tagKeys: [ cost-center, project ] # etiquetas que se sugieren al cargar costos
  budgets:                         # presupuesto mensual por ambiente
    prod: 9000
```

Cada elemento (salvo los actores) puede indicar dónde está desplegado y cuánto cuesta por mes:

```yaml
# model/elements/cuentas-api.yaml
environments: [ qa, prod ]          # sin el campo: desplegado en todos los ambientes
finops:
  costs:
    qa: { monthly: 90 }
    prod: { monthly: 980, replicas: 4, sku: m6i.large, note: Reservadas a 1 año }
  tags:
    cost-center: CC-1200
```

- `monthly` es el costo mensual estimado en la moneda del workspace; `replicas`, `sku` y `note` son
  opcionales. Un costo cargado para un ambiente donde el elemento no está desplegado no se suma.
- Los totales se acumulan por jerarquía: un sistema suma sus contenedores y componentes. Un grupo
  (cuenta cloud, datacenter) suma a sus miembros y lo que contienen, sin contar dos veces, más su
  costo propio (red, servicios compartidos).
- Las etiquetas de `finops.tags` se heredan: un contenedor sin `cost-center` usa el de su sistema.
- La app muestra los costos en el lienzo (capa de costos, filtrable por ambiente), en el inspector
  y en el panel **Costos** (por ambiente contra presupuesto, por sistema, grupo y etiqueta), y los
  exporta a CSV (una fila por elemento y ambiente).
- Aegon avisa si un elemento usa un ambiente que no está definido en `aegon.yaml`.

## Simulador de carga

El modo **Simular** de la app, `aegon simulate` y la herramienta `simulate` del MCP responden lo
mismo: con cierto tráfico de entrada, cuánto le llega a cada parte, qué se queda sin margen primero
y hasta cuánto aguanta. Es un modelo, no una medición: sirve para ver órdenes de magnitud y
encontrar el cuello de botella.

No hace falta cargar nada: el recorrido sale de las relaciones y las réplicas, del despliegue. Dos
campos opcionales afinan el resultado donde se conoce el dato:

```yaml
# model/elements/pagos-api.yaml
load:
  capacity: 450        # pedidos por segundo que atiende UNA réplica

# model/relations/api-gateway--pagos-api.yaml
calls: 0.4             # llamadas al destino por cada pedido que atiende el origen (por defecto 1)
```

Cómo se calcula:

- **Por dónde entra.** Por las relaciones que salen de un actor (repartido entre ellas según su
  `calls`; por defecto, en partes iguales). Sin actores, por lo que nadie llama.
- **Por dónde sigue.** Cada pedido que una parte atiende recorre todas sus relaciones (el peor
  caso); `calls` lo ajusta (`0.4` = cuatro de cada diez, `3` = tres llamadas por pedido). Los
  componentes cuentan para su contenedor.
- **Cuánto aguanta cada parte.** `load.capacity` por la cantidad de réplicas del ambiente: las de
  sus instancias desplegadas; si no hay despliegue, las de `finops.costs.<ambiente>.replicas`; si
  tampoco, una. Sin `load.capacity` se supone por tipo (un servicio, 300 por segundo; una base
  relacional, 1.000; un caché, 20.000…) y el resultado lo marca como supuesto. Un sistema externo y
  una app que corre en el dispositivo del usuario no tienen límite conocido.
- **Qué pasa al saturar.** Una parte atiende hasta su capacidad y solo eso sigue hacia adelante.
  Quien la llama en línea queda frenado. Lo que llega por un bus no frena a nadie: se acumula. Una
  relación hacia un bus se toma como consumo si su etiqueta lo dice ("Consume eventos", "Escucha…").

## Flujos

Un flujo cuenta cómo viaja un pedido por la arquitectura: quién le habla a quién, en qué orden y
qué pasa si algo falla. La app lo reproduce como una presentación: la cámara enfoca los elementos
de cada paso (y abre el lienzo L2 o L3 que los muestra), la relación del mensaje se anima en su
sentido y el resto queda atenuado.

```yaml
# flows/transferencia.yaml
id: transferencia
name: Transferencia desde la app
description: Desde que el cliente confirma hasta que recibe la notificación.
view: home-banking-containers       # lienzo donde se reproduce
steps:
  - type: message                   # un elemento le habla a otro
    from: app-movil
    to: api-gateway
    title: POST /transferencias
    description: "Body: `{ origen, destino, importe }`"
  - type: process                   # un elemento hace algo por su cuenta
    element: fraude
    title: Evalúa el riesgo
  - type: paths                     # bifurcación
    mode: alternate                 # alternate: uno u otro · parallel: todos a la vez
    title: ¿Se aprueba?
    paths:
      - name: Aprobada
        steps:
          - { type: message, from: pagos-api, to: eventos, title: Publica pagos.autorizados }
      - name: Rechazada
        steps:
          - { type: message, from: pagos-api, to: eventos, title: Publica pagos.rechazados }
  - type: goto                      # continúa en otro flujo (y vuelve)
    flow: notificar-cliente
  - type: note                      # contexto sin elementos
    title: Fin
```

- Un `message` usa la relación entre `from` y `to` (o la indicada en `relation`); si no hay
  relación, se dibuja una flecha temporal. Los pasos se numeran `1, 2, 3`; dentro de un camino,
  `3A.1`, `3B.2`.
- Los caminos tienen un solo nivel (un camino no contiene otra bifurcación).
- Aegon avisa si un paso apunta a un elemento, relación o flujo que no existe.

## Comentarios

Notas, preguntas o advertencias sobre un lienzo, con respuestas. Viajan con el workspace (y con
git), así las ve todo el equipo.

```yaml
# comments/c-mgz1k2ab.yaml
id: c-mgz1k2ab
view: home-banking-containers
element: banking-db                 # anclado: se mueve con el elemento (x, y relativos)
x: 196
y: -14
icon: question                      # message, info, question, warning, idea, check, flag, bug, lock, star
color: violet                       # accent, ok, warn, danger, violet, neutral
title: Costo de la base             # opcional
body: ¿Migramos a Aurora Serverless?
author: Arquitectura
at: 2026-10-15T14:20:00.000Z
resolved: true                      # opcional
replies:
  - { author: Equipo Canales, at: 2026-10-16T09:05:00.000Z, body: Lo evaluamos el próximo trimestre. }
```

## Templates

Un template es un modelo de Aegon reutilizable. Hay dos tipos:

- **Workspace**: un workspace completo (por ejemplo, el de ejemplo "Banca digital"). Sirve para
  crear un workspace nuevo o para inicializar una carpeta vacía.
- **Bloque**: un grupo de elementos con sus relaciones y su layout relativo (un API gateway con su
  proveedor de identidad, un productor y consumidores de Kafka…). Se inserta en un lienzo del nivel
  que corresponde: los IDs se generan de nuevo, los containers y componentes toman como `parent` el
  elemento que abre el lienzo y se copian los lienzos internos del bloque.

Los **bloques de despliegue** son piezas de infraestructura para no arrancar un despliegue de
cero: una red con subredes y balanceador, un clúster con namespaces, un datacenter con firewall y
el borde web (DNS, CDN y WAF). Se insertan solo en lienzos `level: deployment`, y ahí no entran
los bloques de C4. Vienen sin proveedor ni direcciones, para completar. Al insertarlos:

- Cada nodo, infraestructura o instancia queda con `environments: [<ambiente del lienzo>]`.
- Se conservan el anidado (`parent`) y el layout del bloque: cada marco envuelve a sus hijos.
- Si el bloque se suelta dentro de un nodo del lienzo (doble click adentro), sus elementos de
  primer nivel toman ese nodo como `parent`. Si no entra, el nodo y los que lo contienen crecen
  para seguir envolviéndolo, y lo que tenían al lado se corre.

Los templates incluidos vienen con la app. Los que guarda el usuario ("Guardar como template…"
sobre una selección o sobre el workspace) quedan en la biblioteca local del navegador o de la app de
escritorio; no forman parte de los archivos del workspace.
