# Prototipo HTML de CAS (`prototype/cas.html`)

Laboratorio visual de diseño. No es una segunda aplicación: es un único HTML autónomo con datos y ejecuciones simulados.

**Referencia de CAS:** `main` en `18bd8a04690e1f7c272ba02b8dd8d63e6e12da6a` más la rama `feat/e5-1-4-chronology-settings` (Cronología, validada). **Estado:** etapas A, B, C y D aprobadas; etapa E (verificación y cierre) implementada, pendiente de aprobación.

## Cómo se usa
- Abrir `prototype/cas.html` directamente en el navegador. No necesita Electron, servidor ni dependencias.
- El CSS de la sección 2 del archivo es el de CAS, copiado sin reescribir. Los experimentos (tipografías, tamaños, paletas, espaciados, layout) van **solo** en la sección 3 («EXPERIMENTOS»), que queda vacía en la réplica; borrarla devuelve el prototipo a CAS.
- Un experimento puede adelantarse a CAS. CAS real no se toca hasta que se apruebe un resultado; entonces se traslada y el prototipo se vuelve a sincronizar. Mientras el prototipo esté adelantado, la diferencia se anota aquí (sección «Experimentos en curso», hoy vacía) y no cuenta como regresión de CAS.
- **Fuera del build y del instalador (obligatorio).** Hoy no hay empaquetador configurado: Vite solo compila `index.html` y `src/`, `dist/` no contiene el prototipo y `build/` solo tiene los iconos. Cualquier configuración futura de empaquetado (electron-builder, Forge, `files`, `asarUnpack`, `.npmignore`, copia de `public/` u otra) debe excluir `prototype/` y comprobarse antes de publicar un instalador: el empaquetado de una carpeta completa lo incluiría.
- Es autónomo: un solo archivo, sin red, servidor, `<link>`, `fetch` ni recursos externos (se comprobó cargándolo desde `file://` sin ninguna petición). La única biblioteca incluida es highlight.js 11.11 (la misma versión de CAS, BSD-3; aviso de licencia en el propio archivo), dentro de su `<script>` inicial.

## Reglas de sincronización
- Cada cambio visual o funcional aprobado en CAS actualiza el prototipo en el mismo PR (regla en `AGENTS.md`), y esta tabla indica qué sección tocar.
- Al sincronizar, actualizar la referencia de commit de arriba y la cabecera del propio HTML.

## Correspondencia componente de CAS → sección del HTML
| CAS | Prototipo (`cas.html`) | Etapa |
|---|---|---|
| `src/styles.css` y `*.css` de componentes | Sección CSS 2 (verbatim) | A |
| `src/icons.tsx` | JS 2 · `P`, `ic`, `casLogo`, `duetFace` | A |
| `src/store.ts` (layout, historial, modo, panel, tema) | JS 3 · `S`, `go`, `back`, `setMode`, `togglePanel`… | A |
| `components/Shell.tsx` · `Titlebar` | JS 4 · `titlebarHTML`, `fitContext` | A |
| `components/Shell.tsx` · `Sidebar` | JS 4 · `sidebarHTML` | A |
| `views/Views.tsx` · `ChatHome`, `CodeHome` | JS 4 · `homeHTML` | A |
| `components/Composer.tsx` (controles visibles del inicio) | JS 4 · `composerControlsHTML` | A |
| `components/Composer.tsx` (`envMenu`, `openWhere`, `projMenu`, `micMenu`) | JS 4 · `envMenuHome`, `whereMenuHome`, `projMenuHome`, `micMenu` | C |
| `components/Panel.tsx` (estructura y vacíos) | JS 4 · `panelHTML` | A (contenido: D) |
| `components/ui.tsx` · `MenuHost`, `Items`, `showMenuTip` | JS 3 · `openMenu`, `itemsHTML`, `rowHTML`, `openSub`, `showMenuTip`; JS 4 · `paintOverlay` | A (motor) y C (búsqueda por lista, «Mostrar N más», acciones de fila, casillas, tooltips, subniveles) |
| `views/Views.tsx` · `ConvView` (mensajes, `.reply`, pie), `DuetHome` | JS 4 · `convShell`, `renderConv`, `convoHTML`, `replyHTML`, `homeHTML(kind)` | B |
| `markdown/*`, `UserText.tsx` | JS 4 · `md`, `mdLive`, `codeFrame`, `userText`, `measureUserText` | B |
| `ToolActivity.tsx`, `tool-activity.ts`, `FilePanel.tsx`, `word-diff.ts`, `ExecutionStatus.tsx` | JS 4 · `groupHTML`, `callHTML`, `diffHTML`, `reasoningHTML`, `execStatusHTML` | B |
| `ApprovalCard.tsx` | JS 4 · `approvalHTML`, `approvalActions`; JS 5 · `decideApproval`, `allowAction` | B |
| `Attachments.tsx` | JS 4 · `docCard`, `messageAttachmentsHTML`, `previewHTML`; JS 5 · `addFiles` | B |
| `ActivityLine.tsx`, `activity-line.ts`, `label-motion.ts`, `activity-dots.ts` | JS 3/4 · `ACT`, `DOT_FRAMES`, `activityLabel`, movimiento de etiqueta | B |
| `ModeChip.tsx`, `ChatModeSelector.tsx`, `Context.tsx` | JS 4 · `modeChip`, `chatModeMenu`, `ctxHTML` | B |
| `ModelSelector.tsx` | JS 4 · `CATALOG`, `modelSelectHTML`, `modelMenu` | C |
| `CodeFoot.tsx` | JS 4 · `folderMenuItems`, `whereMenuConv`, `branchMenu`, `replyHTML` | C |
| `Shell.tsx` (menús de sesión, clic derecho, Fijados) | JS 4 · `convMenu`, `codeConvMenu`, `convContextMenu`, `sidebarHTML` | C |
| `Modals.tsx` (Buscar, Cambiar nombre, Eliminar, Compartir, Atajos, Novedades, Comentarios), `CloseSession.tsx` | JS 4 · `openModal`, `modalHTML`, `searchHTML`, `closeSessionHTML`, `modalOk` | C |
| `FolderTrust.tsx` | JS 4 · `trustFolder`, `trustHTML` (`<dialog>` nativo) | C |
| `EnvModal.tsx`, `EnvEditor.tsx`, `EnvParts.tsx` | JS 4 · `newEnvHTML`, `editEnvHTML`, `folderSection`, `envPopHTML`, `placePops` | C |
| `Modals.tsx` · `SettingsModal` (todas las secciones), `CodeSettings`, `Form`/`Info` (SSH, conector, planes, Nueva tarea programada) | JS 4 · `settingsHTML`, `settingsBody`, `codeSettingsHTML`, `sshHTML`, `connectHTML`, `upgradeHTML`, `newScheduleHTML` | D |
| `CatalogSettings.tsx` (Proveedores, modelo predeterminado) | JS 4 · `providersHTML`, `modelDetails`, `S.prov` | D |
| `FolderSettings.tsx`, `TrustedFolders.tsx`, `SavedPermissions.tsx` | JS 4 · `foldersHTML`, `trustedDialogHTML`, `permsHTML` | D |
| `views/Library.tsx` | JS 4 · `libraryHTML`, `libData`, `libDdItems`, `libFiltersMenu`, `libCreateMenu`, `libStick` | D |
| `views/Views.tsx` · `Projects`, `Plugins`, `Explore`, `Scheduled` | JS 4 · `projectsHTML`, `pluginsHTML`, `exploreHTML`, `scheduledHTML` | D |
| `views/Project.tsx` (`ProjectView`, `ProjectPanel`, `ProjectSettings`) y `NewProject.tsx` | JS 4 · `projectHTML`, `projectPanelHTML`, `projectEditHTML`, `newProjectHTML`, `createProjectFromModal` | D |
| `components/Panel.tsx` (contenido de cada pestaña) | JS 4 · `panelBodyHTML`, `termRun` | D |
| `components/Activity.tsx` | JS 4 · `activityHTML`, `actShowMenu` | D |
| `profile-contract.ts`, `ProfileAvatar.tsx` (nombre, iniciales, saludo, foto) | JS 3 · `profName`, `profInitials`, `profAvatar`, `profGreeting`; acción `avatar` | E |
| `App.tsx` (zoom), `Views.tsx` (clase `conv-wide`) | JS 3 · `ZF`, `VW`, `VH`, `applyPrefs` | E |
| `Markdown.tsx` (rehype-highlight + lowlight `common`) | `<script>` inicial con highlight.js; JS 4 · `highlightCode` | E |
| `Composer.tsx` (pegado largo, validación de adjuntos), `chat-contract.ts` | JS 4 · `pasteLongText`, `addFiles`, `draftOk`, `provisionalTitle` | E |
| Verificación de fidelidad, esta guía, regla en `AGENTS.md` | — | E |

Duet queda en la etapa B (pantalla de inicio y conversación), junto con las conversaciones; Explorar y Programadas, en la D, con las demás páginas.

## Etapa B: ejecuciones simuladas
Las conversaciones de Chat y Code reproducen la interfaz *viva* de CAS (no la heredada); solo las de Duet usan los bloques heredados de `store.ts`. El motor simula fases, herramientas, autorizaciones, cancelación y error con los mismos textos, temporizadores y animaciones.
Palabras clave que el texto enviado puede contener para provocar un caso:
- `#error`: termina en «Error de ejecución».
- `#lento`: razonamiento largo (útil para detener la ejecución).
- `push`, `publicar` o `subir` (Code): pide autorización de operación remota; solo ofrece «Permitir una vez».
- Chat en modo Manual con `busc`, `web`, `sitio`, `internet` o `http`: bloque de permiso `web_fetch`.
En Code con modo Manual se piden edición y comando; «Permitir siempre» en una edición solo cambia la sesión a «Aceptar ediciones» (no hay permisos persistentes ni comodines).

## Etapa C: menús, selectores y modales
- **Menús:** todos los del compositor, de la barra de título, del sidebar y de las sesiones (botón `…` y clic derecho). Cada lista tiene su propia búsqueda; las filas deshabilitadas de CAS siguen deshabilitadas. El tooltip de una fila (`tip`) aparece a los 350 ms (por ejemplo, el de Worktree sin carpeta).
- **Selectores:** modelo y esfuerzo (por conversación; en el inicio, por modo), carpeta o entorno de Code, «Se ejecuta en» (Worktree y rama base), proyecto o carpeta de Chat y Duet, pie de Code (carpeta, Local, rama) y micrófono.
- **Modales:** Buscar (pestañas, flechas, Enter, archivados), Cambiar nombre, Eliminar y Archivar (con o sin cambios sin confirmar), Compartir, Atajos, Novedades, Enviar comentarios, confianza de carpeta (variantes Chat y Code), Nuevo entorno (Local, Nube, SSH, Remote Control y sus subvistas) y Editar entorno (guardar, eliminar con confirmación). Escape cierra primero lo que está encima: menú, ventana flotante, confirmación o subvista, y luego el modal.
- **Datos de ejemplo:** catálogo de modelos (`qwen4:latest` con esfuerzo configurable, `llama4:latest` sin razonamiento, `gemma4:latest` con esfuerzo sin confirmar), carpetas confiables, dos entornos (`web-app`, `api-server`) con sus ramas, y una sesión con cambios sin confirmar (`Migrar endpoints a v2`) para el aviso de eliminación.
- Atajos: `Ctrl+K` Buscar, `Ctrl+/` Atajos.
- Los textos de las ventanas de confianza y confirmación son los de CAS; en el modal de entornos, las secciones que CAS marca como «Prototipo» conservan esa etiqueta.

## Etapa D: Configuración, Biblioteca, Proyectos, páginas y paneles
- **Configuración:** todas las secciones de CAS (General, Perfil, Uso, Apariencia, Tu CAS, Capacidades, Notificaciones, Privacidad, Proveedores, Plugins, Code, Aplicación de escritorio; Etapa A de la limpieza de Configuración: sin Facturación, sin Bienestar y sin el acceso «Claves de API» del pie del menú, que se gestionan desde Proveedores) con el buscador del menú. Las filas que CAS mantiene deshabilitadas en Code siguen deshabilitadas y apagadas. Se abre desde el menú de usuario, el de la aplicación, `Ctrl+,`, «Uso» del panel de actividad y los accesos «Abrir Apariencia/Perfil/memoria».
- **Proveedores:** lista, «Agregar proveedor» (populares, locales y personalizados), formulario de endpoint, página del proveedor (General, Modelos con detalle por modelo, Avanzado). Es un catálogo de ejemplo (Ollama con los tres modelos del selector y los seis proveedores populares). **Las credenciales no se manejan:** «Clave de API» muestra el campo, descarta lo que se escriba y no guarda nada; «Comprobar conexión» avisa que no hay conexión real.
- **Carpetas:** registro (Worktree, fijar, quitar, «Mostrar todo»), «Carpetas de confianza» (`<dialog>` nativo, quitar confianza, agregar) y «Permisos guardados» (vacío, como en un CAS sin permisos guardados).
- **Páginas:** Tu biblioteca (Recientes, Artefactos, Chats/Code, Programadas; filtros, orden, agrupación, Crear, cuadrícula/lista, banner, barra y días con comportamiento sticky), Proyectos (buscar, ordenar, fijar, Editar, Eliminar), Plugins, Explorar y Programadas. Cada vez que se entra a una página, su estado local vuelve al inicial, como en CAS.
- **Proyecto:** conversación con hilos sugeridos (inician hilos simulados que se resuelven solos), panel Hilos/Contexto con pestañas extra, Nuevo proyecto (contexto: repositorio, archivos, carpeta, carpeta local, artefacto) y Configuración del proyecto (General, Notificaciones, Memoria, Entorno, Uso, Avanzada).
- **Paneles:** contenido de Cambios (ejemplo de diff; sin sesión muestra el vacío de CAS), Navegador (iframe aislado con un artefacto de ejemplo), Archivos, Terminal (simulada: `ls`, `clear`), Chat lateral, Tareas, Documentos y demás; y el panel de actividad de Code (secciones colapsables, menú «Mostrar» con clic derecho, ventana flotante cuando hay panel lateral).

## Etapa E: verificación y cierre
- **Preferencias de Apariencia.** Se reproducen los efectos que CAS tiene hoy y solo esos: **Zoom** (en CAS lo aplica Electron con `setZoom`; aquí, zoom CSS del documento con viewport lógico = ventana ÷ factor, de modo que el modo estrecho y los menús se comportan igual), **Ancho de la conversación** (clase `conv-wide`, 748 → 900 px, en vivo) y el **nombre de perfil**. En CAS, «Fuente de la interfaz», «Fuente de las respuestas», «Movimiento» y «Contraste» **solo se guardan**: ningún estilo ni componente las lee (el único movimiento reducido es el del sistema, `prefers-reduced-motion`, que los CSS ya contemplan). El prototipo se comporta igual y no les inventa efecto.
- **Capacidades (Etapa B).** Reproducción de las cuatro capturas de Claude Desktop: Capacidades, Sandboxes en la nube, Voz, Uso de la computadora, Dónde trabaja CAS, Avanzado, Proyectos, Permisos de sitios y CAS en otras aplicaciones. Todos los controles están deshabilitados y apagados, sin guardar preferencias; reemplaza los tres interruptores anteriores (Búsqueda web, Artefactos y Pensamiento extendido, cuyas preferencias siguen guardadas sin interfaz). «Claude» pasa a «CAS», salvo los nombres de productos de Anthropic (Claude Science, Claude in Chrome) y la mención de Anthropic en Credenciales, pendientes de decisión. Los selectores de modelo de Proyectos muestran «Seleccionar modelo» en lugar de «Opus 5.5». Estilos nuevos en `code-settings.css` (`.cs-dd`, `.cs-desc`, `.cs-note`, `.cs-sel.wide`, `.cs-link.blk`).
- **Cronología (Fase 5 de E5.1.4; aprobada como Experimento 02 y trasladada a CAS en la rama `feat/e5-1-4-chronology-settings`, validada manualmente; pendiente de merge).** Dentro de Configuración → General, debajo de «Modelo predeterminado» (sin entrada nueva en el menú): control de cinco niveles (Solo texto, Discreto, Compacto, Detallado, Todo; «Personalizado» sin sexto nivel cuando los ajustes avanzados no coinciden con ninguno), tabla «Avanzado» con visibilidad, Grupo y Colapso independientes por categoría (Shell, Ediciones, Razonamiento, Avisos, Otras herramientas, Comentarios), «Plegar mensajes largos» y «Ajustar bloques de código al ancho». Valor inicial: comportamiento actual con el Razonamiento oculto (por eso arranca en «Personalizado»). Efecto real sobre las conversaciones de Code y Chat del prototipo, nuevas e históricas, con el orden cronológico intacto. Siempre visibles, sin importar la configuración: autorizaciones pendientes, solicitudes de intervención, errores, operaciones bloqueadas/denegadas/canceladas/interrumpidas y avisos de cambio de directorio; el indicador de actividad sigue mostrándose aunque la categoría en ejecución esté oculta. «Comentarios» es una fila fija sin interruptor de agrupación (el texto del asistente siempre se ve). Fuera de alcance, sin filas: Subagentes (E7), Actividad en segundo plano (E7), Archivos modificados (E5.1.6) y Ancho de la cronología (ya existe en Apariencia). Diferencias con OpenCode: sin subagentes, títulos «Grupo/Colapso» en español, descripciones de nivel adaptadas sin mencionar subagentes ni «Usado». Iconos `eye` y `eyeOff` (también en `src/icons.tsx`). Conversaciones de ejemplo solo del prototipo para validar el experimento: «Ejemplo de Cronología (Code)» (razonamientos consecutivos, lecturas consecutivas, creación y edición de archivos, comandos Shell consecutivos, comentarios intermedios, una operación fallida, una respuesta final y un segundo turno con una autorización pendiente, mensaje largo y bloque de código con línea larga) y «Ejemplo de razonamiento (Chat)» (razonamientos consecutivos y mensaje largo); se descartan al terminar la validación. Estilos en el bloque `timeline-settings.css` de la sección 2 (y la regla `body.tl-wrap` dentro de `markdown.css`); la sección EXPERIMENTOS vuelve a estar vacía. Datos en `S.prefs.timeline` (en CAS: `prefs.timeline` en SQLite, validado por `timelineOf` en `ui-state.ts`). Reglas comunes con `src/tool-activity.ts`: ningún grupo de herramientas ni de razonamiento atraviesa otro evento intermedio, esté visible u oculto (comentario, razonamiento, herramienta de otra categoría oculta, aviso de directorio). Las conversaciones de ejemplo y `sampleRun` existen solo en el prototipo, nunca en CAS. Diferencia conocida: en CAS los valores se guardan como booleanos; el prototipo usa 0/1.
- **Perfil** (antes Cuenta; sin «¿Qué describe mejor tu trabajo?»). Nombre preferido o, si falta, nombre completo (`profile-contract.ts`): aparece en el pie de la sidebar y en el encabezado del menú de usuario, las iniciales reemplazan al icono del avatar, y el saludo del inicio cambia según el modo («Buenos días/tardes/noches, X», «¿Qué sigue, X?» en Code, «¿Sobre qué reflexionamos, X?» en Duet); «Saludarte por tu nombre» lo desactiva. Foto de perfil: «Cambiar/Quitar foto» con el selector del navegador, solo durante la sesión.
- **Resaltado de sintaxis:** ahora es highlight.js 11 real (lenguajes `common` + dockerfile + powershell, como `Markdown.tsx`), con las mismas clases `hljs-*`; sustituye al resaltado aproximado de la etapa B.
- **Adjuntos:** pegar un texto de 4000 caracteres o 60 líneas en Chat o Code lo convierte en «Texto pegado.txt» (con los mismos rechazos y avisos de CAS); el formato, el tamaño por archivo, el total y el límite de 100.000 caracteres se validan al enviar, no al agregar, como en `Composer.tsx`. Duet no adjunta.
- **Títulos de sesión:** el título provisional es el de `provisionalChatTitle` (primera línea con contenido, sin Markdown ni marcas de lista, cortada entre palabras a unos 45 caracteres y sin «…»; «Chat con adjuntos» sin texto; no consulta ningún modelo) y no se pisa si la sesión se renombró a mano. El título generado por Pi llega después en CAS y no existe aquí.
- **Carrusel «Crea algo nuevo»** de la Biblioteca: flechas «Anteriores/Siguientes» según el borde con contenido. «Enviar comentarios» del menú de usuario avisa «Comentarios (simulado)», como en CAS (el modal queda en Ayuda).
- **Inventario.** Se contrastó el código de CAS con el prototipo: los 15 tipos de modal que CAS abre con `openModal` y las 9 vistas (inicio, Duet, sesión, Proyectos, Proyecto, Biblioteca, Plugins, Explorar, Programadas) existen; los iconos usados existen todos (`drive` tiene su versión de color); todas las etiquetas de menú, `aria-label`, `data-tip` y avisos coinciden. Los controles `data-act` tienen acción (salvo los de arrastre y el doble clic de la vista previa, que usan otros eventos).
- **Verificación.** Escenarios automáticos con Electron (fuera del repositorio) que cargan `file://…/cas.html`: inicio, conversaciones, Code, menús, modales, Configuración, páginas, paneles y actividad, en claro, oscuro y 700 px, más las pruebas de la etapa E. Resultado: sin fallos ni errores de JS. Las expectativas obsoletas de etapas previas se corrigieron (cabecera con espacios, 6 entradas en el menú de la aplicación, orden de grupos tras plegar, título provisional) y el error de `sc-c7` era del propio script: hacía clic en «Ver todo» desde Code, donde CAS no tiene ese botón; ahora comprueba su ausencia en Code y su acción en Chat.

## Cambios visuales posteriores al PR #52 (sincronizados)
- **Sidebar con scroll completo:** `.sb-body` (navegación + grupos) hace el scroll; `Fijados`/grupos ya no tienen contenedor propio. Pie y cabecera fijos.
- **Sidebar cerrada con peek:** pasar el mouse por el botón «Mostrar barra lateral» la muestra encima del contenido (`.sidebar.drawer`, sin scrim) y se oculta al salir; el clic la deja abierta. Estado `sidebarPeek` (CAS: `store.ts`; prototipo: `peekStart/peekEnd`). No se oculta con un menú o diálogo abierto.
- **Peek sobre el título:** mientras la sidebar se muestra por hover, el título de la sesión (`.ctx.under`, z-index 30) queda debajo y no se mezcla con ella.
- **Línea bajo la cabecera de la sidebar:** solo con la barra fijada y desplazada (`.sidebar.sb-scrolled::before`, `--bd2`, a 44 px); nunca en el peek por hover.
- **Panel lateral a toda la altura:** con el panel abierto (conversación, ancho ≥ 768 px) el panel empieza en y=0 (`.panel.top`), la cabecera termina donde empieza el panel (`.tb` con `right = ancho del panel`) y Compartir / panel de actividad quedan en la cabecera de la conversación; el botón del panel (`.tb-pbtn`) queda sobre el panel, junto a los controles de ventana. Proyectos y páginas no cambian.
- **Cabecera de sesión:** línea inferior (`.tbline`) siempre en conversaciones, y botón Compartir solo con icono (tooltip «Compartir»).
- **Ancho de la conversación (Apariencia):** Estrecho / Mediano / Ancho, medidos sobre capturas de Claude (escala ≈ 0,91 según los controles de ventana): composer 768 / 960 / 1280 px y texto 736 / 928 / 1248 px (`.convo` 784 / 976 / 1296 y `.reply` 816 / 1008 / 1328 con 24 px de relleno; clases `.cw-mid`, `.cw-wide`). El composer ahora también se ensancha con la preferencia. Antes: 700 px (Estrecho) y 852 px (Ancho).
- **Scroll de la conversación a toda la altura:** la zona de desplazamiento (`.scroll.cv`) ocupa desde la cabecera hasta el borde inferior y el composer (`.reply`) flota abajo sin cambiar de posición; el relleno final del contenido sigue el alto del composer (`--replyh`, medido con ResizeObserver). La barra de scroll llega hasta abajo, como en Claude.
- **Tooltip del botón de la sidebar** alineado a la izquierda (`data-tipl`) para que no se corte.
- **Barras de desplazamiento como Claude:** 12 px, pista transparente (mismo fondo que su contenedor), pulgar redondeado de 6 px (`#aaa` en claro, `--faint` en oscuro; `--muted` al pasar) y flechas arriba/abajo (izquierda/derecha en horizontales), con variante oscura. Reemplaza el `::-webkit-scrollbar` anterior.

- **Reintentar un turno sin respuesta (ex Experimento 03):** icono «Reintentar» junto a la línea de estado de error o «Respuesta detenida.» (`.exec-status .ib`); deshabilitado, con «Hubo cambios: continuá con un mensaje nuevo», si el turno pidió write, edit o powershell. Acción `retryfail`.
- **Empezar desde cero / Sin carpeta:** son estados distintos. Composer grande de Code (pantalla inicial): «Empezar desde cero» (también en el menú). Sesión ya iniciada sin carpeta: la barra lateral la agrupa bajo «Sin carpeta» (el entorno guardado sigue siendo «Sin proyecto») y el pie de la conversación muestra «Sin carpeta» y el panel de actividad → Entorno muestra «Elegir carpeta...». CAS trabaja en `~/.cas/sessions/<id>`, que no aparece en el selector de carpetas ni se convierte en entorno o proyecto.
- **Guardar como entorno (pendiente de E5.1.6):** en Claude Desktop aparece como «¿Conservar estos archivos? Guardar como entorno» bajo el resumen de archivos modificados, junto a Deshacer. No está en el menú de la sesión (se retiró del prototipo y de CAS) y no se implementa hasta E5.1.6.
- **Búsqueda de Configuración:** los resultados salen en un menú flotante bajo el campo (1,5 veces su ancho), agrupados por categoría (icono y nombre) con sus opciones con sangría, coincidencias en azul, fila activa en gris y tres opciones por categoría y «+N más», que al pulsarlo muestra en el mismo menú todas las restantes de esa categoría (el contador desaparece, el menú se ajusta al contenido, el campo conserva texto y foco; sin «Mostrar menos»); sin coincidencias dice «No hay configuraciones coincidentes». La barra lateral y el panel derecho no cambian mientras se escribe. Al elegir un resultado se cierra el menú, se limpia el campo, se abre la categoría y se desplaza y resalta unos 1,8 s en amarillo suave el elemento. Mismo algoritmo que CAS (`src/settings-search.ts`) sobre el contenido real de todas las secciones montado fuera de la vista. Cada resultado muestra solo el título real (el texto propio de `.tx` o del encabezado; nunca descripciones, insignias, valores de controles ni tablas) y se resaltan todas sus coincidencias; lo que no tiene título no es un resultado. El campo recibe el foco al abrir Configuración (`data-af`), no al cambiar de categoría, y sin texto no hay menú.

## Experimentos en curso
Ninguno. La sección «EXPERIMENTOS» del HTML está vacía.

Descartado: **Experimento 01 · Tipografía del CAS anterior** (pilas serif/mono del prototipo anterior, tamaños y interlineados por componente) y su ajuste A (+1 px a todos los tamaños). Se evaluó en el prototipo y no se adoptó; se retiró del HTML y no se trasladó a CAS. Las mejoras visuales siguientes se harán directamente sobre CAS y el prototipo se sincroniza después.

## Mejoras visuales pendientes (registradas, sin implementar)
Scroll sin flechas · desplazamiento completo de la sidebar (no solo las sesiones) · panel lateral como expansión del layout · revisión de tipografías, tamaños, pesos, interlineados y espaciados · nitidez en Electron frente al navegador · paleta del prototipo anterior · paleta cálida de Claude · «CAS Original» como opción de apariencia.

Diferencias comprobadas por DevTools (referencias para experimentos, no instrucciones):

| Propiedad | CAS actual | Prototipo anterior |
|---|---|---|
| Fuente efectiva | Segoe UI Variable Text | Segoe UI Variable Text |
| Tamaño del mensaje | 14 px | 15 px |
| Altura de línea | 21 px | 23,25 px |
| Color del texto claro | #1F1F1F | #242424 |
| Fondo de burbuja claro | #F5F5F5 | #E8E8E5 |

## Limitaciones conocidas del prototipo
- Segoe UI Variable solo existe en Windows; en otros sistemas la tipografía y la nitidez difieren.
- No hay controles de ventana ni regiones de arrastre nativas: queda reservado el hueco de 146 px a la derecha de la barra de título, como en CAS.
- Etapa B, aproximaciones: sin fórmulas KaTeX (ningún contenido de ejemplo las usa; incluir KaTeX con sus tipografías sumaría unos 600 KB sin que nada lo muestre); la validación de adjuntos y los títulos quedaron alineados con CAS en la etapa E.
- Etapa C, aproximaciones: el selector nativo de carpetas se reemplaza por el del navegador (entrega solo el nombre de la carpeta; sin la ruta completa en Chrome); «Mostrar en el Explorador» y «Copiar ruta» no abren el sistema (la ruta se copia, lo demás avisa que requiere CAS en Electron); el catálogo, las ramas y las carpetas son de ejemplo; «Cambiar rama» solo agrega la petición al compositor, como en CAS, y no ejecuta Git; las sesiones con Worktree no crean ninguno.
- Etapa D y E, aproximaciones: «Fuente de la interfaz», «Fuente de las respuestas», «Movimiento» y «Contraste» solo se guardan, igual que en CAS; con Zoom distinto de 100 % las media queries del CSS (p. ej. la columna de Configuración a 860 px) usan el ancho real de la ventana y no el lógico, a diferencia de Electron; el selector de archivos, carpetas, artefactos y foto de perfil usa el del navegador; los proveedores nuevos no descubren modelos (no hay servidor); la sección «Entorno» de Configuración, que CAS abre desde el panel de actividad de una sesión en la nube, queda vacía como en CAS; Instrucciones y Memoria de la sesión y Remote Control del panel de actividad son de ejemplo.
- Estados de CAS que dependen de una sesión real de Pi o de Git y que el prototipo no reproduce porque sus sesiones son de ejemplo: sesión con Worktree vinculado (filas «Copiar ruta del worktree», «Mostrar en el Explorador» y «Abrir en terminal» de la rama, fila «Worktree» del panel de actividad), HEAD desacoplado («Copiar commit»), «Abrir repositorio en GitHub» (requiere un remoto), contadores de cambios del panel de actividad, lista de modelos vacía («Configurar proveedores») y los avisos de error de IPC. Se incorporarán cuando CAS tenga un dato de ejemplo equivalente.
- Implementados en la etapa D: Configuración (y los accesos «Uso» y «Ctrl+,»), Nuevo proyecto y Configuración del proyecto, Tareas programadas, Mejorar plan y panel de actividad. Siguen sin acción, como en CAS, «Conectar GitHub» (el selector de repositorios avisa que CAS aún no se conecta) y los accesos que CAS no abre desde ninguna pantalla (conexión SSH y conector: el modal existe pero ningún control del prototipo lo abre).
- Las respuestas, imágenes y documentos de las conversaciones son datos de ejemplo; el título de una sesión nueva es el provisional de CAS.
- Nada es real: Pi, credenciales, carpetas, Git y terminal son simulados o no existen.

## Prototipo anterior
`docs/diseno/prototipos/claude-v2.5.html` se conserva intacto, sin versionar, como referencia histórica.
