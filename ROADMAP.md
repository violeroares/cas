# Roadmap de Chris Agent Studio

Base del roadmap comprobada en `main` (`6ba01d9`). D1–D7 son decisiones funcionales aprobadas y se consolidan en la [especificación de Proyectos](docs/proyectos.md#6-decisiones-arquitectónicas-aprobadas). El orden E3–E17 está **aprobado**. E3.1 a E3.4 y E3.5.1 están aprobadas e integradas; E3.5.2 está implementada, pendiente de validación manual definitiva; E3.5.3 a E3.5.5 están cerradas y aprobadas en `main`. E3.6 está implementada en su alcance autorizado, pendiente de revisión manual. E4 y las etapas siguientes requieren autorización expresa antes de comenzar.

## Etapas integradas y aprobadas

Los hashes identifican el punto de integración comprobado en el historial local. Las etiquetas se conservan según lo acordado. El historial no se usa para inferir el cierre de etapas sin aprobación.

| Identificador | Resultado incorporado | Evidencia en `main` |
| --- | --- | --- |
| E0 | Prototipo Electron, referencia de interfaz y navegación. | `5574828` |
| E1 | Proveedores, catálogo, autenticación, capacidades, selección, esfuerzo y persistencia SQLite. | `4c8c13c` |
| E2.1 | Chat con Pi, sesiones, streaming, cancelación, reintentos y alternativas. Incluye el renderizador Markdown integrado con el Chat real. | PR #1, `d3ba174` |
| E2.3 | Estados reales, cronómetro y bloques nativos de razonamiento con Markdown progresivo. | PR #2, `7a9814b` |
| E2.4 | Adjuntos reales, historial y reintentos, vistas previas y guardado de copias. | PR #3, `7eb57cb` |
| PR #4 | Menú y selección de contexto inicial en el modal Nuevo proyecto. Mejora del prototipo; todavía registra referencias y metadatos. | PR #4, `6ba01d9` |

**Complemento de Chat previo a E4** · Aprobado mediante validación manual con Qwen4 local, incluidos los ajustes finales de autorización. Selector de carpetas individuales/múltiples con preferencia predeterminada, confianza temporal y persistente de E3; modos Manual/Automático y operaciones nativas de consulta `read`, `ls` y `find` con autorización de destino. La solicitud de lectura identifica el archivo concreto y el indicador distingue «Esperando autorización». El menú del encabezado reutiliza las acciones del sidebar y los títulos automáticos utilizan ModelRuntime y la persistencia nativa de Pi, con prioridad del título manual. Todo el complemento de Chat está aprobado. Code y Proyectos conservan su alcance aprobado.

## Orden aprobado de implementación

Verificar PI FIRST, UI FIRST, UI LOCK y REGRESSION FIRST en cada subetapa, con aceptación antes de avanzar. Las subdivisiones detallan entregas comprobables dentro de sus etapas.

### E3 — Infraestructura compartida

Objetivo y dependencia. Sobre E1 y E2, establecer el límite común de entornos, carpetas, permisos y destinos antes de habilitar herramientas. Pi aporta catálogo, credenciales, sesiones y operaciones inyectables. CAS valida IPC, persiste la confianza y controla el alcance efectivo.

| Subetapa | Entrega y verificación |
| --- | --- |
| E3.1 — Contratos compartidos de entornos y capacidades · Aprobada en rama | Contratos e IPC de consulta de solo lectura, identidad local estable, inferencia independiente y capacidades no disponibles. Ver [contrato E3.1](docs/infraestructura-compartida.md). Validación de referencias, compatibilidad con Chat y confianza desconocida. |
| E3.2 — Selección de carpetas y confianza persistente · Aprobada en rama | Selector nativo y confirmación persistente por carpeta. Ver [E3.2](docs/infraestructura-compartida.md#e32--selección-y-confianza-persistente). Probar cancelación, persistencia y cambio de proveedor sin reiterar la confianza local. |
| E3.3 — Servicio centralizado de permisos y revocación · Cerrada y aprobada en rama | Entornos nombrados como entidades de SQLite con identificadores propios y vínculos al registro E3.2, migración de preferencias, revocación global desde Configuración y nueva confirmación para recuperar confianza. Validar identidad, relaciones, revocación, IPC y destinos independientes. Ver [E3.3](docs/infraestructura-compartida.md#e33--entornos-permisos-y-revocación). E3.4 prepara los contratos y adaptadores. E3.5 define las modalidades de ejecución. |
| E3.4 — Integración de operaciones restringidas con Pi · Cerrada y aprobada en rama dentro del alcance ajustado | Contratos de alcance, autorización por operación y adaptadores nativos Pi de denegación. Pruebas de rutas, revocación, identidad y junctions reales, con ejecución final de PowerShell confirmada por el usuario. Las herramientas permanecen indisponibles por falta de aislamiento comprobado. Ver [E3.4](docs/infraestructura-compartida.md#e34--integración-restringida-de-herramientas). |
| E3.5 — Infraestructura de ejecución local | Priorizar Local confiable, con autorización explícita y controles preventivos. Los comandos usan los permisos del usuario de Windows. Local aislado queda como capacidad futura, sin degradación automática. Ver [E3.5](docs/infraestructura-compartida.md#e35--modalidades-de-ejecución-local). |
| E3.6 — Integración visual y pruebas de regresión · Implementada en el alcance autorizado, pendiente de aprobación | Preparación compartida en Main con definiciones nativas de Pi, corrección funcional de selección por conversación, reglas `.gitignore` y pruebas de regresión sin cambios visuales. Autorización de destino aprobada y guard de envío preparado en Main; pendiente validación manual. Herramientas de agentes deshabilitadas. |

**Desglose aprobado de E3.5**

- **E3.5.1 — Investigación arquitectónica** · Cerrada y aprobada. MXC, Gondolin y otras soluciones quedan como candidatos. El volumen independiente obligatorio se descarta por ahora.
- **E3.5.2 — Contratos y autorización de ejecución** · Implementada, pendiente de aprobación. Registro independiente de confianza y selección de múltiples carpetas por sesión o entorno; una única confianza al seleccionar para trabajar autoriza Local confiable. Fijar o quitar de Configuración conserva la confianza y vínculos. Migración, revocación explícita y disponibilidad de modalidades; sin herramientas ni terminal.
- **E3.5.3 — Operaciones nativas de archivos** · Cerrada y aprobada. Adaptadores Pi para Local confiable, selección individual/múltiple y entornos, validaciones preventivas de rutas e identidad y revocación por operación. Activación en agentes reservada para E4; Local aislado indisponible. Reglas de `.gitignore` en `find` implementadas en E3.6.
- **E3.5.4 — Comandos y supervisión de procesos** · Cerrada y aprobada. PowerShell, Git y Node con operaciones nativas Pi, supervisión mediante Windows Job Objects, autorización, streaming, cancelación y revocación de descendientes incluso tras finalizar el shell, limpieza y cierre de Electron. Herramientas indisponibles para agentes hasta las etapas correspondientes.
- **E3.5.5 — Protección y validación integral** · Cerrada y aprobada. Protección preventiva del perfil y credenciales, entorno acotado, redacción de secretos conocidos, cierre de autenticación OAuth e IPC validado. Pruebas de archivos, procesos, servicios locales y regresiones. Local confiable conserva los permisos del usuario; Local aislado sigue indisponible.

### E4 — Code real, herramientas, terminal, Git local, ramas, worktrees y recuperación individual

Sobre E3. Pi aporta sesiones, herramientas, eventos y cancelación. CAS aplica política al checkout y usa Git para estado, historial, diferencias, ramas y worktrees. La terminal Local confiable depende de la autorización explícita y la supervisión verificadas en E3.5. Local aislado requiere aislamiento comprobado.

- **E4.1** — Implementada, pendiente de validación y aprobación manual. Sesión real y herramientas locales autorizadas. Verificar lectura, edición permitida, streaming, cancelación y carpetas sin Git.
- **E4.2** — Implementada, validada manualmente en Electron con Qwen4 y aprobada e integrada en `main` (PR #16). Terminal controlada: en Code (modos distintos de Plan y sin reintento) el agente recibe la herramienta nativa `powershell` de Pi, ya supervisada por E3.5.4/E3.5.5 (Windows Job Objects, streaming, cancelación, timeout de 120 s por defecto, revocación de carpeta/entorno, entorno acotado y redacción de secretos). Se ejecuta en la primera carpeta autorizada y los resultados vuelven al modelo para que continúe. Plan, reintentos y Chat siguen sin terminal. En modo Manual la aprobación muestra el comando solicitado dentro del bloque de permiso existente (sin cambios de componentes). Una respuesta con `powershell` se considera con efectos y bloquea el cambio de rama alternativa, como `write`/`edit`. En Aceptar ediciones, `powershell` se ejecuta sin preguntar solo si el analizador nativo de PowerShell (`Parser`, sin ejecutar nada) verifica que es de solo lectura (lista inicial reducida, parámetros por nombre completo, sin redirecciones, bloques de código, métodos ni argumentos opacos); en cualquier otro caso solicita autorización, dentro o fuera del proyecto. Manual, Plan y Automático conservan su política. Git dedicado, ramas y worktrees quedan para E4.3/E4.4. Verificar procesos hijos, permisos, cancelación y conservación de efectos confirmados.
  - **Validación de E4.2:** pruebas manuales en Electron con Qwen4 satisfactorias (terminal PowerShell, permisos, títulos automáticos de Code, truncado del encabezado, menú de sesión de Code con entradas pendientes deshabilitadas, anchos de los menús de Modo de permisos, pies del composer). Suite completa en verde tras el menú de sesión de Code; los ajustes posteriores (anchos de menú y textos del pie) se verificaron con typecheck y build.
  - **Pendiente (política de permisos):** la equivalencia completa de Manual y Automático con Claude Desktop sigue pendiente, en especial el clasificador de riesgo de Automático (hoy Automático no pregunta y Manual pregunta antes de cada herramienta en Code). Solo Aceptar ediciones tiene clasificación de PowerShell (analizador nativo, solo lectura).
  - **Requisitos visuales acordados para E5.1 (no implementados en E4.2):** lista de tareas dinámica; actividad agrupada y desplegable; mensajes descriptivos de progreso; razonamiento desplegable; cronómetro; y eventos de compactación. Referencia: Claude Desktop y Codex. Requieren propuesta visual y aprobación previa (UI LOCK).
- **E4.3** — Git local, ramas y commits autorizados. Probar detección, estado, historial, diferencias, checkout con cambios previos y conflictos.
  - **E4.3.1** — Completada y aprobada. Servicio Git de solo lectura en Main (detección, estado, historial, ramas, diferencias, límites, redacción de secretos, repositorios hostiles y autorización por carpeta).
  - **E4.3.2** — Completada y aprobada. IPC tipado y conexión de la interfaz existente: rama en el pie y en Actividad, listado de ramas, panel Cambios con diferencias reales, sección «Cambios» de Actividad con totales reales (incluye líneas de archivos nuevos y respeta el `core.autocrlf` del sistema) y actualización ante cambios externos. Ajustes visuales aprobados: ancho y espaciado de Actividad, tipografía de la sidebar. «Crear PR» queda deshabilitado.
  - **E4.3.3** — Completada, validada manualmente en Electron con Qwen4 y aprobada. Reconocimiento conservador de `git status`, `git diff`, `git log` y consultas de ramas de solo lectura en Aceptar ediciones, sobre el parser nativo de PowerShell: argumentos verificados por lista cerrada, rechazo de opciones globales, salidas a archivo, drivers externos y firmas, y autorización obligatoria si la configuración local del repositorio puede ejecutar programas, mueve el árbol de trabajo o hay submódulos. `git add`, `git restore` y el resto de operaciones piden autorización. Manual, Automático y Planificación no cambian.
  - **E4.3.4** — Completada, validada manualmente con Qwen4 y aprobada. El selector «Cambiar rama» deja `Cambia a la rama \`<nombre>\`.` en el composer, sin enviarlo; el usuario lo edita y decide cuándo enviarlo. Los ítems quedan deshabilitados con una ejecución en curso en esta u otra sesión sobre las mismas carpetas, con conflictos, con merge, rebase, cherry-pick, revert o bisect sin terminar, o sin commits. En Automático, todo comando que mencione `git` y no sea de lectura verificada pide autorización con el comando completo. **Protección determinista** (hooks `beforeToolCall`/`afterToolCall` de Pi): si un cambio de rama falla o el usuario lo deniega, el resto de esa ejecución queda limitada a lecturas; no se editan archivos, ni se descarta, guarda con stash o confirma, ni se prueban otras opciones sin una nueva solicitud del usuario. La tarjeta de autorización queda siempre visible al aparecer. **Limitaciones conocidas:** la detección se basa en el texto del comando, por lo que un script, alias o programa que invoque Git internamente no se detecta; dos sesiones sin ejecución comparten la rama de la misma carpeta (lo cubre E4.4 con worktrees); las ramas remotas no se listan.
  - **Ajustes de la validación manual de E4.3.4** — «Abrir una carpeta» reemplaza la selección anterior (la selección múltiple se conserva con «Agregar carpeta»); elegir una rama deja `Cambia a la rama \`<nombre>\`.` en el composer sin enviarlo, y las protecciones contra descartar, sobrescribir o guardar con stash no dependen del prompt: son hooks deterministas de Pi (ver E4.3.4); el botón de detener es un cuadrado sólido redondeado sin fondo, negro en claro y claro en oscuro.
  - **Requisito para E5.1** — Los cambios de archivos producidos por operaciones Git que cambian o restauran el árbol de trabajo (`switch`, `checkout`, `restore`, `reset`, `merge`, `rebase`, `stash`) no se contabilizan como ediciones del agente.
  - **E4.3.5** — Completada, validada manualmente con Qwen4 (incluido el fallo de un hook `pre-commit`) y aprobada. Commits autorizados por PowerShell con la autorización y los hooks nativos de Pi: el flujo es `git add <rutas>` explícito y luego un único `git commit -m "mensaje"`. Una guardia determinista rechaza antes de pedir autorización: `-a`, rutas, `--amend`, `--no-verify`, `-n`, `--allow-empty`, `--author`, `-F`, opciones globales (`-c`, `-C`), encadenados, tuberías, expresiones, `& git` y `git.exe`; y los estados con conflictos, merge/rebase/cherry-pick/revert/bisect sin terminar, nada preparado o sin identidad efectiva en Git (nunca se inventa ni se modifica). Si un commit falla (por ejemplo por un hook) o se deniega, el resto de la ejecución queda limitada a lecturas: sin ediciones, cambios de configuración, desactivación de hooks ni otras escrituras. Los hooks de Git corren de forma nativa, sin autorizaciones adicionales. Sin cambios visuales. **Limitación conocida:** la detección se basa en el texto y el árbol sintáctico del comando; un script, alias o programa que invoque Git internamente no se detecta, y `push` y `--amend` siguen pidiendo autorización como cualquier Git que modifica.
  - **E4.3.6** — Completada, validada manualmente en Electron con Qwen4 y aprobada; con ella queda **E4.3 cerrada**. Sin funcionalidades nuevas ni cambios visuales. Se incorporaron pruebas de regresión: ciclo completo de Git (preparar, commit y cambio de rama rechazado con rama, índice, archivos y stash intactos aunque el modelo intente `restore`, `checkout --`, `stash`, `switch -f`, `reset --hard` y ediciones), sesión con varias carpetas (las operaciones Git actúan solo sobre la primera; el segundo repositorio queda intacto, en ambos órdenes) y `git.exe` plantado.
    - **Defecto de seguridad encontrado y corregido (E4.3.1):** el servicio Git lanzaba `spawn('git', …, { cwd })` con el nombre sin ruta. En Windows, sin `NoDefaultCurrentDirectoryInExePath` (el caso normal al abrir la aplicación desde el escritorio), un `git.exe` dentro de la carpeta de trabajo se ejecutaba cada vez que el servicio refrescaba el estado, sin intervención del agente ni del usuario. **Causa:** la búsqueda de ejecutables del sistema incluye el directorio de trabajo del proceso hijo. **Corrección:** `electron/git-executable.ts` resuelve una sola vez la ruta absoluta de `git.exe` (solo `git.exe`, nunca `.cmd` ni `.bat`) a partir del `PATH` del proceso Main, ignorando entradas vacías, relativas y las del directorio de trabajo; el servicio ejecuta Git siempre por esa ruta y sin shell, rechaza un ejecutable situado dentro de la carpeta inspeccionada y, si no hay Git, informa `git-unavailable` sin recurrir a `git` sin ruta. **Evidencia:** reproducido en el runtime real de Electron antes de corregirlo (el exe plantado se ejecutó); después de corregirlo, las pruebas del servicio (con y sin la variable de Windows, con entradas vacías y relativas en el `PATH`, sin Git y con ejecutable dentro de la carpeta) y la prueba en Electron pasan, y se comprobó que la prueba del servicio falla sin la corrección. **Alcance:** esta resolución no protege frente a un `PATH` del sistema ya comprometido.
    - **Limitaciones conocidas de E4.3 (consolidadas):** la detección de comandos Git por el agente se basa en el texto y el árbol sintáctico del comando, por lo que un script, alias o programa que invoque Git por dentro no se detecta; en Automático solo se pide autorización por esa detección hasta que exista el clasificador de riesgo; `push` y `--amend` piden autorización como cualquier Git que modifica; dos sesiones sin ejecución comparten la rama de la misma carpeta (lo cubre E4.4 con worktrees); las ramas remotas no se listan (E10); en una sesión con varias carpetas, Git y el agente actúan sobre la primera carpeta autorizada.
    - **Validación manual de E4.3.6 (Electron, Qwen4):** protección contra un `git.exe` plantado; creación de archivos, `git add` y `git commit` con autorizaciones independientes; cambio de rama rechazado por modificaciones incompatibles conservando rama, HEAD, índice, archivos y stash; commit rechazado por el hook `pre-commit` conservando incluso el SHA256 del hook; sesión con varias carpetas con `add` y `commit` solo sobre el primer repositorio (verificación externa de ambos repositorios y de los hashes de sus archivos); actualización automática del panel Cambios; revisión visual en modo claro y oscuro sin regresiones.
- **E4.4** — Worktrees optativos y recuperación individual básica. Probar carpeta y rama actuales, rama nueva y worktree, con reinicio o interrupción, cambios preservados y sin repetición de efectos confirmados.
  - **Diseño aprobado de E4.4:** solo dos modos, Local y Worktree. Los worktrees viven en `.cas/worktrees/` dentro del proyecto, con `.git/info/exclude` sin tocar `.gitignore`. Activar Worktree, elegir la rama base y enviar el primer mensaje autoriza la creación, que hace Main (nunca el modelo) con un nombre de rama único generado. Un worktree no es un sandbox: PowerShell en Local confiable puede salir de él. Un worktree por repositorio (clave: directorio común de Git), compartido por las carpetas del mismo repositorio con sus rutas relativas y con rama base propia por repositorio. CAS solo administra los worktrees que crea. Sin reanudación automática de ejecuciones interrumpidas y sin repetir operaciones de efecto desconocido. Archivar nunca borra; al eliminar una sesión se ofrece conservar o quitar el worktree, con confirmación adicional si hay cambios pendientes y protección de commits propios no integrados. Las ramas se conservan por defecto y solo se borran con autorización explícita y si están integradas. Nunca se redirige en silencio una sesión con worktree ausente al repositorio original.
  - **E4.4.1** — Persistencia de vinculaciones y resolución del directorio efectivo. Completada, validada manualmente con Qwen4 y aprobada. Migración 11 de SQLite (`worktrees` y `session_worktrees`) y módulo `electron/worktree-links.ts`: registro de la intención antes de crear, estados `creating` (creación incompleta), `active`, `kept`, `missing`, `cleanup-error` y `removed` con transiciones permitidas, vinculación sesión-carpeta-worktree con ruta relativa validada y un único dueño por worktree, rama observada frente a rama esperada y resolución del directorio efectivo en `prepare()`. Una sesión Local (sin vinculaciones) no cambia; un worktree no utilizable detiene la ejecución con un error explícito y nunca redirige a la carpeta original. Pruebas: suite `worktree-links` (migración desde la versión 10, estados, reinicio de Main, resolución y sesiones Local sin cambios). Validación manual: una sesión Local existente conserva directorio, rama, historial y estado de Git; la autorización de PowerShell y el hook `pre-commit` siguen respetándose.
    - **Limitaciones actuales de E4.4.1:** no se crean ni se usan worktrees reales; una vinculación activa se rechaza con un mensaje explícito hasta que el worktree sea el directorio de trabajo (E4.4.3). No hay bloqueo de operaciones sobre metadatos comunes de Git ni reconciliación con Git (E4.4.2), ni limpieza de vinculaciones al eliminar sesiones (E4.4.7). La coherencia de rama observada es solo modelo de datos, sin conectar a Git.
    - **Ajustes visuales de la validación de E4.4.1 (aprobados):** grupos de la barra lateral con la tipografía de «Fijados», una sola línea con truncamiento, flecha junto al nombre, separación mayor entre grupos desplegados, sesiones alineadas con el grupo (15px, 32px de alto), desvanecido en títulos largos y tooltip con el nombre completo solo cuando está cortado; panel Entorno con carpeta y ubicación abreviadas y ruta completa en el tooltip; selector de carpeta del composer con truncamiento intermedio; panel Cambios con los contadores en un único botón «Abrir cambios» (se corrigió la colisión de la clase `mi` con los ítems de menú) y «Crear PR» de menor tamaño. Los contadores `+N −N` ya se calculaban bien; el defecto era de layout.
    - **Pendiente (acciones Git del panel Cambios):** «Crear PR» sigue siendo el control del prototipo, deshabilitado y sin lógica. Claude Desktop ofrece «Hacer commit de los cambios» y «Publicar en GitHub» según el estado del repositorio y su remoto; implementar esas acciones y su lógica de estado sigue pendiente y debe pasar por las guardias aprobadas de E4.3.
  - **E4.4.2** — Servicio de worktrees en Main: crear, listar, quitar y podar (solo los propios), nombre de rama único, `.git/info/exclude`, creación todo o nada con reversión de lo creado en ese intento, y bloqueo de operaciones sobre los metadatos comunes de Git.
  - **E4.4.3** — Directorio efectivo en archivos, PowerShell, Git, vigilante y confianza; protección de `.cas/worktrees/` frente a las herramientas de archivos de otras sesiones y del archivo `.git` del worktree; rutas relativas con varias carpetas.
  - **E4.4.4** — Conexión de los controles existentes (conmutador Worktree del menú «Se ejecuta en», rama base, creación al primer mensaje, editor de entornos y Configuración); el texto «Prototipo» del conmutador y los avisos de la tarjeta de primer uso requieren aprobación.
  - **E4.4.5** — Exclusión entre sesiones y selector de rama deshabilitado en sesiones con worktree, con explicación y comprobación de coherencia si la rama cambia externamente.
  - **E4.4.6** — Registro de efectos y recuperación sin reanudación automática (Pi inserta un resultado sintético «No result provided» para llamadas huérfanas, insuficiente por sí solo).
  - **E4.4.7** — Ciclo de vida: archivar y desarchivar conservan el worktree, eliminar sesión con conservar o quitar, protección de commits propios no integrados, worktree ausente y reconciliación conservadora. La gestión de worktrees conservados sin sesión irá en Configuración › Carpetas, con propuesta visual aprobada antes de implementarla.
  - **E4.4.8** — Cierre y validación manual con Qwen4.
  - **Pendiente posterior a E4.4:** ubicación externa configurable de los worktrees.

### E5 — Experiencia de ejecución

Sobre E4. Reutilizar eventos de Pi, `steer`, `followUp`, `abort` y compactación. CAS correlaciona tarea, sesión, turno y herramienta y conserva el streaming de Chat.

- **E5.1** — Lista de tareas dinámica y compacta, actividad agrupada y desplegable, mensajes descriptivos de progreso, razonamiento desplegable, cronómetro y eventos de compactación, tomando como referencia Claude Desktop y Codex. Probar eventos reales, orden, errores, foco y movimiento reducido.
  - **Mejoras de interfaz pendientes surgidas de E4.3 (requieren propuesta visual y aprobación previa, UI LOCK):** mejorar el visor de diferencias del panel Cambios tomando como referencia Claude Desktop (encabezados por archivo, bloques desplegables, numeración de líneas y navegación entre archivos); acceso directo a ese visor desde los contadores de líneas agregadas y eliminadas de Actividad; y tarjeta de resumen de los archivos modificados por el agente dentro de la conversación, con acceso a sus diferencias (sin contar como ediciones del agente los cambios producidos por operaciones Git, ver requisito de E4.3).
- **E5.2** — Intervención del usuario y controles de ejecución. Probar enrutamiento al turno correcto, permisos, eventos tardíos y regresión visual de streaming, cancelación y alternativas.
  - **Mejora de interfaz pendiente surgida de E4.3 (propuesta visual y aprobación previa, UI LOCK):** las tarjetas de autorización deben distinguir claramente el directorio efectivo de ejecución de las carpetas autorizadas.

### E6 — MCP, skills y extensiones

Sobre E3–E5 y **antes de E7**. Revisar los paquetes, cargadores y APIs de Pi. CAS autoriza recursos, herramientas, procesos y secretos por entorno.

- **E6.1** — MCP y habilitación controlada de herramientas. Probar servidores ficticios, revocación y rechazo de recursos fuera de ámbito. Panel de Actividad: «Conectores» debe listar los conectores reales de la sesión y, contraído, su cantidad («Conectados: 1»); hoy muestra «—».
- **E6.2** — Skills y extensiones con procedencia verificable y carga explícita. Probar recursos de repositorios sin confianza, errores de carga y regresión del conjunto de herramientas.

### E7 — Subagentes multimodelo, delegación, agentes especializados, paralelismo y equipos

Sobre E4–E6. Reutilizar sesiones independientes, eventos y abortos de Pi. Evaluar el ejemplo oficial de subagentes dentro del límite de permisos de CAS. CAS mantiene cola durable, responsables, ámbitos de escritura y resultados confirmados.

- **E7.1** — Agentes especializados y selección independiente de proveedor, modelo y esfuerzo. Verificar aislamiento de contexto, destinos y conteos.
- **E7.2** — Delegación autorizada y entrega de resultados. El agente principal podrá crear y delegar tareas a subagentes autónomamente, también en modo Code, dentro de los permisos del entorno. Probar idempotencia, intervención y reanudación individual.
- **E7.3** — Paralelismo y equipos. Probar coordinación de escrituras, cancelación aislada, límites, pérdida de conexión y worktrees con cambios pendientes.

### E8 — Duet real

Sobre E3–E7. Pi aporta sesiones y herramientas; CAS adapta el flujo y permisos de carpeta de Duet, con Git opcional.

- **E8.1** — Ejecución individual en entorno local. Probar lectura, tareas sin repositorio y regresión visual.
- **E8.2** — Delegación, intervención y recuperación. Probar reinicio, escrituras concurrentes y cancelación independiente.

### E9 — Proyectos reales, coordinador, hilos, contexto y memoria compartida

Sobre E3–E8 y la [especificación aprobada](docs/proyectos.md). Pi conserva sesiones independientes, ramas, proyección, compactación y uso. CAS administra proyectos, contexto compartido autorizado, memoria, relaciones, no leídos y referencias.

- **E9.1** — Creación, contexto inicial, importaciones, vínculos y persistencia. Probar reinicio, revocación y preservación de originales.
- **E9.2** — Coordinador, hilos y delegación multimodelo. Probar recuperación por hilo, separación entre destinos y uso sin doble conteo.
- **E9.3** — Instrucciones y memoria manual de proyecto y global opcional, luego automatización de memoria autorizada. Reusar historial y compactación para memoria de sesión. Probar aislamiento y cambios de proveedor.
- **E9.4** — Avisos, no leídos y métricas reales de proyecto. Probar eventos confirmados, datos ausentes y reconciliación tras reinicio.

### E10 — GitHub

Sobre Git local de E4 y el control de permisos de E3. Reutilizar Git, GitHub CLI y Pi dentro del alcance autorizado. CAS gestiona conexión opcional e identidad de cuenta y repositorio.

- **E10.1** — Autenticación, búsqueda, selección, clonación, fetch, pull y push. Probar repositorios públicos y privados, revocación y operaciones remotas autorizadas.
- **E10.2** — Pull requests, issues, Actions y merges autorizados. Probar permisos por operación, errores remotos y que CAS siga funcionando sin GitHub. Panel de Actividad: mostrar los pull requests asociados a la sesión (título, número, estado y acciones) y, con «Cambios» contraído, su cantidad («2 pull requests»); habilitar «Crear PR», hoy deshabilitado; y mostrar un contador de pull requests en la barra lateral para las sesiones asociadas. Solo con datos confirmados de GitHub.

### E11 — Navegación web

Sobre E3, E5 y E6. Evaluar herramientas e integraciones de Pi. CAS controla red, destinos, aislamiento y datos de navegación.

- **E11.1** — Navegación autorizada y resultados consultables. Probar destinos permitidos, cancelación y denegación de accesos fuera del alcance.
- **E11.2** — Integración con sesiones y contexto. Probar que contenido web no amplíe permisos ni exponga archivos o secretos.

### E12 — Adjuntos y documentos avanzados

Sobre E2.4 y las políticas de E3/E9. Verificar formatos aceptados por Pi y cada proveedor. CAS aporta solo el procesamiento, metadatos y visores faltantes, previa aprobación de nuevas dependencias.

- **E12.1** — PDF y Office. Probar identificación, extracción o representación admitida, límites, rechazo seguro y procedencia. Contemplar documentos protegidos o dañados.
- **E12.2** — Ampliación de vista previa, vista rápida y visor completo, con historial y copias. Probar fidelidad de la representación, accesibilidad, privacidad y regresiones de adjuntos existentes.

### E13 — Artefactos y Biblioteca

Sobre contexto e identidad de E9 y visores de E12. Pi aporta sesiones, referencias y eventos; CAS gestiona almacenamiento, versiones, procedencia y visores aislados.

- **E13.1** — Artefactos compartidos y Biblioteca. Probar clasificación, búsqueda, fijados, copias, exportación, permisos y reutilización sin duplicados.
- **E13.2** — Artefactos interactivos y vistas personalizadas. Verificar aislamiento de herramientas, archivos y secretos y preservación del panel de Proyectos.

### E14 — Automatizaciones

Sobre cola y recuperación de E7, permisos de E3 y contexto de E9. Pi ejecuta sesiones; CAS programa, persiste historial, zona horaria, permisos no interactivos, idempotencia y política de omisión.

- **E14.1** — Creación mediante instrucciones naturales y programación con CAS abierto. Probar recurrencia, pausa, reintentos y vencimientos.
- **E14.2** — Segundo plano o bandeja; luego servicio independiente con CAS cerrado. Validar cada modalidad ante suspensión, cambio de hora y reinicio.
- **E14.3** — Ejecución remota autorizada, dependiente de E15. Probar pérdida de conexión, reconciliación y denegación de permisos revocados. La ejecución local requiere equipo encendido.

### E15 — Entornos remotos, SSH, Docker y runners

Sobre E3–E4 y contratos de recuperación de E7. Pi sigue ejecutando sesiones y herramientas. CAS controla transporte, identidad, capacidades efectivas y límites de cada entorno.

- **E15.1** — SSH y Docker, validados por separado con modelos locales o cloud. Probar aislamiento efectivo, cancelación y credenciales acotadas.
- **E15.2** — Runners remotos y entornos configurables. Probar conectividad, reconciliación, revocación y exponer solo capacidades disponibles. Habilita E14.3.

### E16 — Integración y configuración final

Sobre los flujos ya validados. Pi conserva el runtime y la persistencia de sesiones. CAS consolida configuración, ayuda, migraciones y experiencia global.

- **E16.1** — Integración de configuración, notificaciones, métricas y migraciones. Probar perfiles limpios y existentes, costos desconocidos y ausencia de doble conteo.
- **E16.2** — Validación integral de flujos y accesibilidad. Comprobar regresiones y diseño aprobado en todos los modos.

### E17 — Empaquetado y distribución

Sobre E16 aprobado. CAS integra el runtime y los datos de Pi en el empaquetado de Electron.

- **E17.1** — Construcción reproducible e instalación, actualización y recuperación en Windows. Probar con perfiles limpios y existentes.
- **E17.2** — Distribución autorizada. Validar el artefacto final, instrucciones y canal antes de publicar.

### Dependencias transversales que se adelantan

- E3–E5 fijan las identidades, correlación de eventos, bloqueo por sesión y política de destinos. E4 incorpora recuperación individual básica. E7 añade coordinación durable antes de equipos, Proyectos y automatizaciones.
- E4 entrega Git local antes de GitHub y de la escritura concurrente sobre repositorios. Duet y Proyectos pueden funcionar sin Git.
- E9 puede reutilizar los visores y el guardado de E2.4. La procedencia y las referencias se preparan desde E3 y E9. Los formatos avanzados, artefactos activos y vistas personalizadas llegan con E12 y E13.
- Capturar eventos y uso desde la primera sesión ejecutable. Proyectar avisos, no leídos y costos conforme haya datos verificables. Preparar el contrato remoto antes de E15 para automatizaciones, con ejecución remota efectiva después de la validación del runner.
- Verificar para cada subetapa las APIs de la versión instalada. Pi 1.10.0 aporta modelos, sesiones, herramientas configurables, eventos, cancelación, compactación y ejemplos de delegación. La [especificación técnica](docs/proyectos.md#3-responsabilidades-y-reutilización) distingue estas APIs de las garantías que CAS debe demostrar.

### Deuda técnica

- **Revisión de `useS` (`src/store.ts`).** El hook guarda su resultado por estado de la store, no por selector. Un selector que depende de propiedades o de valores capturados del componente devuelve el valor anterior si solo cambian esas entradas. Se corrigió en el panel de Actividad y en `ProjectPanel` (clave por proyecto) y `ProjectSettings`, y `ConvView` y `ProjectView` ya se montaban con clave. Hay un aviso en el código. Revisar el hook como etapa propia: reutilizar el resultado solo con el mismo selector, comparar arrays campo por campo y validar los 47 usos con la suite completa y una revisión visual en claro y oscuro.
