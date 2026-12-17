# Proyectos de CAS

Especificación funcional con decisiones D1–D7 aprobadas. Base verificada en `main`, commit `6ba01d9`, incluido el PR #4. Las APIs se contrastaron con los paquetes `@earendil-works/pi-coding-agent` y `@earendil-works/pi-ai` **1.10.0** instalados. La documentación externa complementa las declaraciones y ejemplos de esa versión. El [roadmap aprobado](../ROADMAP.md#orden-aprobado-de-implementación) ordena las dependencias entre modos. Proyectos corresponde a E9 y está pendiente de implementación.

## 1. Relevamiento del prototipo

| Superficie | Comportamiento observado | Trabajo pendiente |
| --- | --- | --- |
| [Listado y navegación](../src/views/Views.tsx), [sidebar](../src/components/Shell.tsx) | Crea y lista proyectos, busca por nombre, ordena por nombre o actividad, fija y ofrece editar y eliminar con confirmación. Archivar excluye del listado principal. Se guardan datos de interfaz. | Actividad y no leídos con eventos reales, gestión de archivados, consistencia del sidebar, búsqueda sobre el repositorio de proyectos y eliminación por titularidad. |
| [Nuevo proyecto del PR #4](../src/components/NewProject.tsx) | Nombre obligatorio, objetivo opcional y menú de contexto con repositorio, archivos, carpeta, vínculo local y artefacto. Arrastre y selección producen fichas removibles. El selector local devuelve una ruta real. El selector de repositorios toma referencias conocidas o acepta `propietario/repositorio`. El selector de artefactos usa referencias del prototipo y admite enlaces. | Archivos y carpetas solo generan metadatos, sin leer o copiar contenido. El arrastre de carpetas registra la entrada superior. La referencia GitHub no acredita acceso ni clona. La ruta elegida no concede permiso de lectura, escritura ni ejecución. Las fichas de archivo, carpeta y artefacto pierden su origen o valor al convertirse en `PFile`. |
| [Área del proyecto](../src/views/Project.tsx) y [panel](../src/components/Panel.tsx) | Sidebar, área de conversación, encabezado del coordinador, panel derecho redimensionable, Hilos, Contexto, expandir, ocultar y menú `+`. Renderizador Markdown y selector de modelo reutilizados. | El coordinador responde con temporizador y abre hilos ficticios. Abrir un hilo crea una conversación de prototipo con texto precargado. Adjuntar, dictar y actualizaciones no tienen operación real en esa vista. |
| Hilos | Búsqueda por título y grupos En curso, Inactivo y Resuelto. Menú de filtro y miniaturas. | El filtro ofrece rótulos sin filtrar realmente. Los estados, finalizaciones y miniaturas usan datos de muestra. Faltan identidad de sesión estable, alta manual operativa, intervención y resultados verificables. |
| Contexto | Instrucciones llevan a configuración, filtro básico por nombre, fila de carpeta vinculada, área de fijados y lista plana. | Agregar crea un PDF ficticio. La ordenación Editado carece de fecha real, los filtros carecen de aplicación y la cuota es fija. Faltan árbol, breadcrumbs, permisos, fijación, contadores y operaciones de archivo. |
| Pestañas adicionales | `+` agrega Tareas programadas o Vista personalizada como pestañas vacías; existe un listado global de tareas de prototipo. | Faltan artefactos reales con visor y configuración de panel, y un programador con estado durable. Una etiqueta de recurrencia guardada no ejecuta una tarea. |
| Configuración | General edita nombre, icono, color, instrucciones, modelos/esfuerzo, auto-continuación y archivo. Notificaciones guarda preferencias. Memoria edita el objetivo. Entorno guarda rótulos, carpetas, predeterminada por índice y referencias GitHub. Avanzada duplica el objeto local. | Las instrucciones no llegan al coordinador, `MEMORY.md` es una fila visual, las preferencias no producen avisos, el uso muestra 4 % fijo, la nube y la exportación son simuladas. En Entorno, cancelar el selector de carpeta puede generar una ruta de ejemplo. No hay revocación operativa ni aislamiento de la duplicación actual. |
| [Persistencia actual](../electron/ui-state.ts) | SQLite guarda el estado de interfaz saneado. Se conservan metadatos, rutas y aportes del usuario que pasan el filtro. | El saneamiento reconstruye proyectos con archivos, hilos y artefactos vacíos y conserva entradas de usuario del chat. Por eso seleccionar un archivo en el PR #4 no implica que reaparezca al reiniciar. No existe un repositorio de proyectos reales con integridad referencial. |

La referencia visual sigue siendo `6ba01d9`. Los menús, filas, cabeceras, paneles, iconos, orden de foco, dimensiones y estados vacíos existentes se preservan. Las operaciones pendientes conservan los controles visibles y esperan una capacidad real para confirmarse.

## 2. Especificación funcional

### Proyectos y contexto inicial

- Crear con nombre, icono y color, objetivo inicial y contexto opcional. Mantener búsqueda, orden por nombre o actividad efectiva, fijación, indicadores de actividad/no leídos, menú contextual, configuración y archivado reversible. Confirmar eliminación con alcance explícito sobre sesiones, archivos administrados y referencias de terceros. Las notificaciones respetan preferencias globales y del proyecto.
- **Importar** archivos o carpetas mediante diálogo nativo o arrastre crea una copia administrada por CAS. Una carpeta importada conserva jerarquía y metadatos útiles. El origen queda intacto. El resultado muestra importaciones fallidas, límites y conflictos de nombres sin fingir éxito.
- **Vincular** una carpeta local registra una referencia y, con una única confirmación de confianza, una autorización persistente de alcance explícito. Puede consultarse, elegirse como predeterminada y revocarse desde Entorno. Se muestra como ausente o revocada si deja de estar accesible. Elegirla, arrastrarla o aceptar una ficha de contexto por sí solo no autoriza a un agente.
- **Asociar repositorio** registra identidad y acceso comprobable por separado. Distinguir una referencia GitHub de un checkout existente y de un clon administrado. Asociar un **artefacto** selecciona un identificador de un artefacto existente y autorizado. Un enlace sigue siendo una referencia hasta que una operación explícita solicite acceder al destino.
- Conservar el modal y submenús del PR #4. La creación con contexto admite cancelación y resultados parciales explícitos. Los fallos preservan el formulario y las selecciones recuperables.

### Área de trabajo, coordinador e hilos

- Mantener sidebar principal, conversación persistente del coordinador, panel derecho redimensionable con Hilos y Contexto, expansión, ocultación y `+`. Reutilizar componentes internos de Composer, Markdown, adjuntos y ejecución respetando el Composer específico del proyecto.
- Crear hilos manualmente y, después de habilitar delegación, desde el coordinador. Cada hilo tiene identificador estable y una sesión Pi independiente, accesible al volver a abrirlo. Se puede buscar, filtrar y agrupar por estado real, abrir su contexto y sus resultados y consultar artefactos o archivos producidos. Mostrar artefactos publicados y autorizados en la agrupación existente.
- Resolver proveedor, instancia, modelo y esfuerzo del coordinador y de cada hilo mediante el catálogo compartido. El hilo hereda los predeterminados al crearse y admite cambios explícitos. Los datos de la ejecución registran la selección efectiva para interpretar resultados y uso.
- El coordinador propone trabajo estructurado y CAS valida quién delega, destinatario, contexto y alcance. Las comunicaciones son entregas explícitas e idempotentes entre sesiones. Un hilo devuelve resultado, error o solicitud de intervención y referencias autorizadas, con acceso a su historial. La intervención se dirige a la sesión y turno correctos, con envío inmediato o en cola según la semántica de Pi.
- Proyectar ejecución y cancelación de Pi, además de estados de CAS respaldados por su cola y política, como pendiente o esperando autorización. Agrupar los estados en las secciones existentes. Evitar temporizadores que finjan actividad. Al pausar, detener nuevos despachos y acordar el tratamiento de los activos. Reiniciar el coordinador crea una sesión sucesora conservando el historial anterior.

### Contexto, visores y acciones

La pestaña Contexto conserva acceso a instrucciones y fijados. El árbol, breadcrumbs y búsqueda respetan la ubicación visible y el alcance autorizado. Cada fila muestra nombre, tipo, fecha de modificación y metadatos disponibles. Se ofrecen miniaturas seguras y filtros por imágenes, documentos, artefactos y enlaces, con contadores coherentes con el alcance de la lista. Ordenar por nombre o fecha real. Mostrar bytes importados y, si existe, cuota de ese almacenamiento. Una carpeta vinculada se cuenta por separado y no se presenta como una copia almacenada por CAS.

| Elemento | Operaciones |
| --- | --- |
| Menú agregar | Subir desde el dispositivo con archivos o carpeta, agregar un artefacto existente, nueva carpeta administrada y vincular carpeta local. |
| Archivo | Descargar mediante diálogo, vista rápida, copiar, duplicar, obtener información, copiar ruta, fijar/desfijar y eliminar. Copiar y duplicar actúan sobre el elemento y su destino autorizado. Descargar exporta una copia mediante consentimiento. Copiar ruta identifica si la ubicación es administrada o local. |
| Carpeta importada | Obtener información, copiar ruta, fijar/desfijar y eliminar con alcance recursivo informado sobre la copia. |
| Artefacto | Fijar/desfijar, establecer como vista personalizada, copiar enlace si es resoluble y autorizado, cambiar nombre, agregar a carpeta y eliminar; distinguir quitar referencia de borrar contenido administrado. |
| Carpeta local vinculada | Administrar en Configuración → Entorno. Desvincular suspende acceso y conserva originales. Las operaciones de importación, duplicación y borrado del almacén administrado no se transmiten al vínculo. |

Tres modalidades reutilizan una representación común de contenido y metadatos. La **vista previa de adjunto** muestra la representación de conversación de Pi con su procedencia y puede guardar una copia. La **vista rápida** es un modal centrado de solo lectura con foco, Escape y devolución al origen. El **visor completo** permite mantener la conversación lateral y usa la misma resolución de contenido autorizado. Reutilizar `Attachments`, Markdown, controles de copia y el diálogo de Electron. Obtener información muestra nombre, tipo, ubicación y última modificación, más tamaño y propietario cuando se conozcan y correspondan. Los formatos no visualizables ofrecen información y descarga, según permisos. La vista personalizada admite un artefacto seguro fijado, por ejemplo un informe, tablero o lista. Si se mueve o revoca el acceso, la pestaña muestra el estado real del vínculo.

### Configuración

| Sección | Contrato funcional |
| --- | --- |
| General | Nombre, icono, color, instrucciones persistentes, selección multimodelo del coordinador, predeterminados de hilos, archivo y eliminación. Continuar tras límites solo con evidencia del proveedor o política aprobada, vueltas acotadas y sin repetir efectos externos. |
| Notificaciones | Activación por proyecto subordinada a la política global. Avisos por solicitudes de intervención, mensajes del coordinador, respuestas y actividad de hilos. Mostrar no leídos a partir del último evento visto, evitando duplicados por recarga. |
| Memoria | Objetivo inicial, edición, consulta y eliminación de un documento principal equivalente a `MEMORY.md` y notas temáticas. Acceso entre hilos solo autorizado. Memoria automática posterior a la manual, desactivable, con procedencia, revisiones y reglas de visibilidad. |
| Entorno | Carpetas vinculadas, predeterminada por ID estable, concesiones revocables, repositorios y entornos disponibles. Mostrar herramientas/capacidades efectivas por entorno. Separar ubicación de inferencia de ubicación de ejecución. |
| Uso | Hilos completados, artefactos y archivos reales a partir de sus registros. Entrada, salida, escritura y lectura de caché cuando se informen, por coordinador/hilo y agregado. Mostrar costos solo con datos o tarifas fiables e identificar su procedencia. |
| Avanzada | Pausar y reanudar, reiniciar coordinador conservando el historial y tratar ejecuciones interrumpidas. Mantener visibles los controles existentes de duplicación y exportación, sujetos a una política explícita de alcance, archivos, permisos y sesiones. |

Tareas programadas asociadas al proyecto requieren un programador durable, zona horaria, manejo de suspensión/cierre y vencimientos, claves de idempotencia, política de permisos no interactivos, consumo y reintentos. Una tarea pausada no se despacha. D7 fija el orden de ampliación hacia bandeja, servicio independiente y ejecución remota. Cada modalidad requiere soporte demostrado antes de ofrecerse.

## 3. Responsabilidades y reutilización

| Capacidad | Pi o infraestructura reutilizable | Complemento de CAS |
| --- | --- | --- |
| Modelos y sesiones | `ModelRuntime`, `createAgentSession`, `SessionManager`, `setModel`, `setThinkingLevel`, historial JSONL, ramas de conversación y compactación. `CredentialStore`, catálogo, selector y contratos de Chat ya existentes. | Referencias por proyecto, coordinador e hilo, valores predeterminados, selección efectiva y política de cambio de destino. El modelo cloud puede operar con ejecución local restringida y viceversa cuando exista un runner autorizado. |
| Ejecución y comunicación | `subscribe`, `message_update`, eventos de herramientas y `agent_settled`, `abort`, `steer` y `followUp`. El ejemplo oficial incluido de subagentes demuestra ejecución paralela, trabajos encadenados, streaming y aborto en procesos Pi. | Reutilizar los eventos y el estado visual de Chat. CAS necesita despacho durable, correlación de ejecuciones, comunicación entre sesiones y bloqueos. El ejemplo usa `--no-session`, admite `cwd` por tarea y no conserva las sesiones de CAS. Sirve de referencia, con habilitación y frontera de ejecución revisadas antes de adoptarlo. |
| Herramientas y permisos | `createReadOnlyTools`, `createCodingTools`, operaciones inyectables en herramientas, `customTools`, `tool_call` y ejemplo `permission-gate.ts`. | Autorizar capacidades y rutas en el host y en el ejecutor efectivo. Reutilizar herramientas con operaciones limitadas. `cwd`, el gancho de herramientas y el trust de Pi por sí solos no constituyen una jaula para procesos o extensiones. |
| Instrucciones, memoria y contexto | `ResourceLoader`, archivos de contexto de Pi, eventos de contexto, proyección de sesión y compactación. | CAS administra instrucciones revisadas, documentos temáticos y selección de contexto entre sesiones. Inyectar solo material autorizado por turno. La compactación de sesión no es memoria compartida. Controlar la carga de instrucciones de ancestros y de `.pi` y evitar que un repositorio active recursos ejecutables implícitamente. |
| Métricas | Uso reportado en mensajes de Pi, `getSessionStats`, `getContextUsage` y entradas `usage` cuando correspondan. | Agregar por sesión y proyecto con claves estables de evento o entrada. Si un hilo ya se factura por su sesión, su uso reenviado al coordinador se usa como referencia y no se suma dos veces. La facturación puede incluir intentos fallidos o ramas descartadas si hay evidencia. Diferenciar consumo total de contexto activo. |
| Archivos, Git y artefactos | Adjuntos nativos de Pi, previsualización y guardado de copias de CAS, diálogos de Electron y Git ya instalado. | Almacén de archivos importados, índice, metadatos y permisos. Git resuelve ramas, revisiones y worktrees. CAS gestiona autorización, vinculación y ciclo de vida. La conexión GitHub, el registro de artefactos y el programador son interfaces de host pendientes. |

Fuentes de contraste: [SDK de Pi](https://docs.pi.dev/latest/sdk), [eventos](https://docs.pi.dev/latest/json), [extensiones](https://docs.pi.dev/latest/extensions), [seguridad](https://docs.pi.dev/latest/security), [formato de sesión](https://docs.pi.dev/latest/session-format), [compactación](https://docs.pi.dev/latest/compaction) y [Git worktree](https://git-scm.com/docs/git-worktree).

## 4. Arquitectura compartida y límites

**Renderer → IPC tipado → Electron Main → política de capacidades → Pi y adaptadores del host.** El renderer recibe identificadores opacos y resultados acotados. Main resuelve el proyecto, contexto, ámbito autorizado, entorno y modelo por cada operación. Las solicitudes se validan por origen y entidad. Los servicios comunes se extraen de los existentes cuando el segundo consumidor lo requiera. El catálogo, la sesión, la representación de adjuntos y los eventos siguen un solo contrato.

| Consumidor | Carpeta, entorno y permisos | Git y concurrencia |
| --- | --- | --- |
| Chat | Base real existente, sin herramientas por defecto. Contexto de adjuntos y permiso ya aplicado al destino. Una referencia visual de carpeta no concede un `cwd` ni acceso. | Las ramas Pi de respuesta continúan independientes de Git. Mantener el comportamiento del Chat autónomo. |
| Code | Primer consumidor de ejecución local restringida. `cwd` validado, lectura y luego escritura y comandos si se aprueban. Reusar los controles existentes de entorno y permisos. | Detectar checkout, rama real y estado de cambios. Integrar worktree administrado después de validar Git local. Los selectores Cloud, SSH o similares requieren un runner real. |
| Duet | Reutiliza el ámbito local y las herramientas permitidas. Puede operar sobre carpetas sin Git y requerir intervención según cada operación. | Git es opcional. Una carpeta compartida requiere exclusión de escritura o resultados por copia de trabajo identificable. |
| Proyectos | Coordinador e hilos manuales pueden operar inicialmente con Pi sin herramientas, usando contexto explícito. Los hilos con herramientas heredan únicamente la intersección del permiso del proyecto, del hilo y del entorno. | Delegación concurrente de lectura cuando sea segura. Cada hilo escritor usa un ámbito exclusivo o un worktree/branch asignado. Sin Git se serializan escrituras solapadas. |

La unidad autorizada es una raíz canónica con identidad, titularidad, estado y capacidades internas de lectura, escritura y comandos. Revalidar al abrir, al despachar y al acceder. Contemplar enlaces simbólicos, junctions y puntos de reanálisis en Windows, rutas UNC, diferencias de mayúsculas, reemplazo de rutas entre validación y uso y procesos hijos. Cancelar trabajos activos, invalidar concesiones y revisar referencias pendientes al revocar. La decisión E3.5 establece Local confiable, autorizado al confirmar una única vez la confianza de la carpeta, con controles preventivos y supervisión. Los comandos arbitrarios conservan los permisos del usuario del sistema operativo. Local aislado exigirá aislamiento verificable de procesos, descendientes, archivos, red y secretos, y nunca se degradará automáticamente a Local confiable. Un worktree separa archivos de trabajo; comparte referencias y metadatos Git y no impone permisos. Ver [E3.5](infraestructura-compartida.md#e35--modalidades-de-ejecución-local).

El adaptador Git respeta el checkout y cambios del usuario, distingue repositorios internos de asociados y serializa operaciones que alteran referencias compartidas. Registrar worktrees administrados y su responsable. Ante cancelación o reinicio, reconciliar el estado del disco y conservar cambios sin confirmar. Vincular, eliminar o desvincular un proyecto no borra un checkout del usuario. La eliminación de un worktree administrado con cambios o una rama con trabajo requiere confirmación aparte. Clonar, descargar referencias privadas, publicar cambios y modificar ramas protegidas son acciones separadas y autorizadas. Las credenciales GitHub que se incorporen siguen la frontera cifrada en Main y no se entregan al modelo ni al renderer.

### Datos y recuperación

- **Pi** posee mensajes, ramas conversacionales, adjuntos del turno, eventos persistibles, cambios de modelo, entradas de uso y compactaciones. Mantenerlo aislado en el perfil CAS, con directorios de sesión controlados por Main. SQLite conserva identificadores y referencias verificadas para encontrar sesiones. Evitar duplicar transcripts, adjuntos históricos o tokens derivados.
- **SQLite** posee proyectos, objetivo, políticas, asociaciones, referencias de coordinador/hilos, ejecuciones, cursor de lectura, concesiones, artefactos, índice de contexto y preferencias del producto. Añadir tablas por etapa mediante migraciones transaccionales. Conservar el estado legado como fuente de migración idempotente. Preservar datos reales, marcar referencias incompletas y excluir respuestas, hilos, rutas y estadísticas ficticios. Una ruta histórica requiere consentimiento nuevo para convertirse en concesión.
- **Almacén administrado** para bytes importados y artefactos de CAS fuera de SQLite, dentro del perfil, con referencias y titularidad. Importar con staging y reconciliación tras fallos; relacionar versión de contenido y metadatos antes de publicar. No copiar el árbol vinculado. Para memoria, proponer documentos lógicos persistidos por CAS y una vista de `MEMORY.md` y archivos temáticos. Si se aprueba edición externa, usar una fuente canónica para evitar dobles escrituras.
- **Límite de envío** por sesión, operación y destino. Contexto mínimo y manifestado, con procedencia y alcance, incluidas instrucciones, adjuntos, notas, herramientas, resultados y resúmenes. Conservar la protección de E2.4 al cambiar instancia o endpoint. El cambio con contexto protegido exige iniciar sesión sin ese contenido o una autorización explícita y granular futura. No reutilizar un resumen o resultado intermedio para eludir la política de origen.
- **Recuperación** mediante último estado durable, identificadores de ejecución y eventos reconciliados con la sesión Pi. Una ejecución interrumpida se marca como tal. Reanudar solo desde una frontera conocida y con permisos vigentes, sin repetir acciones no idempotentes. Registrar solicitudes y resultados de coordinación por ID. Eliminar únicamente registros, sesiones y archivos administrados cuyo alcance se haya confirmado, preservando los originales vinculados y las referencias compartidas.

## 5. Dependencias de E9 y criterios de aceptación

Los números de esta tabla reflejan dependencias internas de Proyectos. El [roadmap aprobado](../ROADMAP.md#orden-aprobado-de-implementación) sitúa E9 después de la infraestructura compartida, Code, la experiencia de ejecución, MCP/skills/extensiones, los subagentes y Duet. Los trabajos transversales previos habilitan estos hitos sin iniciar anticipadamente Proyectos. GitHub corresponde a E10, los documentos avanzados a E12, Artefactos y Biblioteca a E13, y el programador a E14. E9 preserva sus controles y reutiliza lo disponible sin adelantar esas etapas.

| Hito | Dependencias y alcance | Criterio de aceptación |
| --- | --- | --- |
| 1. Base de proyectos y contexto | Validar contratos de identidad, persistencia, permisos y destino. Conectar creación/listado y contexto administrado del PR #4. Reusar selectores, menús y vistas. Permisos para vínculo y lectura dentro del alcance aprobado. | Tras reiniciar, fichas, jerarquía, instrucciones, vínculos y predeterminada siguen en su lugar. Cancelar no concede acceso. Desvincular no modifica originales. Listado, marcado, archivado y confirmación conservan los flujos. |
| 2. Sesiones y lectura | Sobre 1 y Chat real, activar coordinador y alta manual sin herramientas privilegiadas, y luego lectura autorizada. Reutilizar el ejecutor local común ya validado en Code y Duet. | Abrir el mismo hilo conserva ID, conversación y modelo. Los adjuntos y archivos seleccionados conservan origen y autorización. El flujo reproduce cancelación, streaming y recuperación con datos de prueba. |
| 3. Ejecución local, repositorios y escrituras | Sobre 1 y contratos de sesión de 2. Aplicar en Proyectos las herramientas acotadas, Git local y worktrees ya validados como capacidades compartidas. Separar escritura y comandos. | Lecturas y escrituras de prueba fuera de raíz, con junctions o revocación, se deniegan. Dos sesiones no escriben en el mismo checkout sin coordinación. El árbol y sus cambios previos no se alteran al cancelar. |
| 4. Delegación y actividad | Sobre 2 para coordinación sin escritura; sobre 3 para hilos escritores. Cola durable, comunicación, intervención, concurrencia limitada, uso y notificaciones. | Eventos reales separan coordinador e hilos. Dos hilos pueden usar modelos distintos. Un recibo repetido no duplica mensajes ni uso. Un corte preserva los resultados confirmados. |
| 5. Artefactos, memoria y programación | Visor y artefactos versionados dependen de 1 y resultados reales de 2/4. Memoria manual precede a la automática. Vista personalizada depende de artefactos seguros. Tareas programadas dependen de cola durable, permisos, recuperación y política no interactiva. | Un artefacto autorizado se abre en tres modalidades y puede fijarse sin alterar layout. Revocar visibilidad surte efecto en memoria y artefactos. Las tareas respetan zona horaria, pausa, suspensión y regla aprobada de reintentos. |

GitHub remoto y ejecución en nube se evalúan a partir del contrato de entorno y credenciales. No son dependencias de proyectos locales, Chat o Duet. Se pueden habilitar después sin cambiar la identidad de proyectos, sesiones ni carpetas.

### Estrategia de pruebas de implementación

- **Persistencia y migración** con perfiles temporales, datos de muestra y datos del usuario. Probar migración idempotente, fallo durante importación, borrado de copias, reinicio, conservación del vínculo original y recuperación de la sesión correcta tras cambios de modelo.
- **IPC y permisos** con eventos de origen inválido, IDs ajenos, rutas fuera de raíz, junctions, rutas UNC, permisos revocados mientras hay trabajo, archivos restringidos y cancelación de diálogos. Verificar que las credenciales no aparezcan en prompts, logs ni procesos sin autorización.
- **Pi y concurrencia** con servidor y credenciales ficticios. Cubrir streaming, `agent_settled`, aborto aislado por sesión, ramas Pi/ramas Git, colas, duplicación de eventos y agregación de uso ausente o parcial. Simular caída entre escritura y confirmación de trabajo.
- **Git y archivos** en repositorios descartables, con cambios pendientes, rama ocupada, worktree externo y concurrente. Comprobar árbol jerárquico, fechas, operaciones por tipo, copia exacta de un importado y representación histórica de adjuntos.
- **Visual y accesibilidad** contra `6ba01d9` en claro y oscuro, ventana estrecha/ancha y teclado. Comprobar menú de contexto, cancelación, foco, arrastre, tamaños de panel, menús y tres modalidades de visualización. Ejecutar regresiones de Chat real y de los controles de Code y Duet en cada hito que comparta componentes. Probar internamente E2.4 sin tocar perfiles reales.

## 6. Decisiones arquitectónicas aprobadas

### D1 — Permisos y entornos

Una única confirmación de confianza por carpeta persiste entre sesiones, cierres y reinicios. El servicio común de Code, Duet y Proyectos aplica permisos granulares internamente. Las operaciones ordinarias dentro del alcance concedido y los cambios de proveedor o modelo no solicitan de nuevo confianza en la carpeta. El usuario revoca desde Entorno. Salir del alcance requiere autorización adicional. La confianza local y la autorización para enviar información a un proveedor externo son decisiones independientes.

El aislamiento de comandos, procesos hijos, rutas, junctions y enlaces en Windows debe comprobarse antes de habilitar las capacidades que lo requieren. La interfaz solo describe como aislados los entornos con controles efectivos verificados.

### D2 — Contexto y memoria compartida

Cada proyecto comparte instrucciones, memoria editable y automática, contexto, archivos y artefactos según autorización. Cada hilo conserva una sesión Pi independiente y persistente. Coordinador e hilos eligen proveedor, modelo y esfuerzo por separado. La comunicación transmite resultados o referencias pertinentes y evita duplicar conversaciones completas.

La memoria manual precede a la actualización automática. La memoria global es opcional y respeta el aislamiento entre proyectos. Una política persistente gobierna los intercambios entre modelos locales y proveedores externos, de modo que el trabajo ordinario ya autorizado no requiera confirmaciones repetidas. Pi sigue a cargo de la proyección del contexto de cada sesión, su historial y su compactación.

### D3 — Git y GitHub

Git local y GitHub son capacidades compartidas. El orden aprobado comienza con detección de repositorios, estado, ramas, historial, diferencias, creación y cambio de rama, commits y worktrees. Después se incorpora la conexión opcional de GitHub para repositorios públicos y privados autorizados, búsqueda, selección, clonación, fetch, pull, push, pull requests, issues, GitHub Actions y merges autorizados.

Reutilizar Git, GitHub CLI y las capacidades de Pi aplicables a cada operación. CAS conserva flujos utilizables en carpetas sin Git y sin una cuenta de GitHub. La conexión de una cuenta no concede autorización general para operaciones remotas.

### D4 — Entornos locales, Nube y SSH

La ubicación de la inferencia y la de las herramientas se seleccionan por separado. La primera implementación prioriza carpetas, repositorios y worktrees locales con modelos locales o cloud. El contrato de entorno permitirá incorporar SSH, Docker, runners remotos y entornos cloud configurables después. Queda fuera del inicio la infraestructura cloud propia. Los controles del prototipo permanecen visibles y las capacidades pendientes quedan deshabilitadas.

### D5 — Ramas y worktrees

El usuario puede trabajar en la carpeta y rama actuales, crear una rama en la misma carpeta o usar un worktree independiente. La administración automática por el coordinador se limita a tareas para las que se autorizó esa modalidad. Registrar tarea, agente responsable, rama y worktree. Coordinar escrituras que se solapen y permitir lecturas paralelas seguras.

Preservar cambios pendientes ante fallo, cancelación o reinicio. Quitar un worktree con cambios pendientes requiere autorización. Ramas, worktrees, commits, push, PR y merges se mantienen dentro de sus autorizaciones explícitas. Un worktree separa copias de trabajo. La seguridad exige controles adicionales del entorno.

### D6 — Pausa, recuperación y continuidad

Persistir sesiones, tareas, progreso y resultados confirmados. Recuperar por agente cuando sea posible, sin detener por defecto todo el proyecto. **Pausar** suspende nuevos despachos y conserva el estado recuperable. **Reanudar** retoma desde una frontera segura. **Detener** interrumpe una ejecución activa y conserva los resultados y cambios ya producidos. **Cancelar** retira el trabajo pendiente y, si está activo, solicita detenerlo y registra el desenlace. Reiniciar el coordinador conserva su historial.

Contemplar cierre de CAS, reinicio de Windows, pérdida de conexión, límites del proveedor y errores del modelo. No repetir automáticamente efectos externos confirmados o de resultado incierto. Conservar archivos, ramas y worktrees. La continuación automática exige configuración activa y evidencia de restablecimiento. La reasignación manual de modelo respeta la política de privacidad. Un cambio automático de proveedor requiere autorización previa. Reutilizar sesiones, eventos, historial, cancelación y compactación de Pi.

### D7 — Artefactos, Biblioteca y automatizaciones

Artefactos y Biblioteca son capacidades de todos los modos. Incluir documentos, código, imágenes, gráficos, diagramas, dashboards y listas de tareas. Permitir visualización, edición cuando corresponda, copia, descarga, organización, versionado cuando corresponda y vinculación a proyectos. Los artefactos interactivos se aíslan de herramientas, archivos y credenciales.

Biblioteca centraliza archivos administrados y artefactos con procedencia por conversación, proyecto, hilo y agente, búsqueda, filtros, carpetas, fijados y exportación. Reutiliza contenido sin copias innecesarias y permite usar un artefacto como vista personalizada.

Las automatizaciones se crean mediante instrucciones naturales y admiten ejecución programada o recurrente. Cada una tiene instrucciones, modelo, esfuerzo, entorno y permisos propios, más historial persistente, zona horaria, idempotencia, reintentos, pausa y recuperación. Definir el tratamiento de ejecuciones omitidas y de permisos no interactivos. El orden aprobado es CAS abierto, segundo plano o bandeja, servicio independiente con CAS cerrado y, finalmente, entornos remotos autorizados. La ejecución local necesita una computadora encendida.

## 7. Investigación y validación pendientes

Las decisiones D1–D7 están aprobadas. Siguen por demostrar el ejecutor aislado en Windows y la frontera de confianza de procesos hijos; el mecanismo concreto de política de destino y revisión de memoria automática; la autenticación y granularidad de credenciales de GitHub; el arbitraje de escrituras y la reconciliación de worktrees; los puntos de reanudación y comprobación de efectos externos; y el sandbox del visor y ciclo de vida del programador en cada modalidad. También deben verificarse las fuentes de cuota, precios y métricas antes de mostrarlas como reales.

La extensión de ejemplo de subagentes y la carga de configuraciones, skills o MCP de repositorios requieren evaluación de alcance y procedencia antes de habilitarse. La adaptación de textos heredados, como la promesa de ejecución sin preguntas del PR #4, debe comunicar la capacidad efectiva sin cambiar el diseño aprobado. Cada hito requiere validación funcional y visual. La aprobación de D1–D7 no habilita implementaciones ni certifica mecanismos técnicos todavía no probados.
