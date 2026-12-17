# E3.1 — Contratos compartidos de entornos y capacidades

Estado de E3.1 en `feat/e3-shared-infrastructure`: aprobada tras revisión documental y validación manual de Chat real. Base `main`, `e885297e26ddbea95b23a20fdbfd220862a911c7`. Sigue las decisiones D1–D7 de [Proyectos](proyectos.md) y el [roadmap](../ROADMAP.md#e3--infraestructura-compartida).

## API y responsabilidades

La inferencia usa `InferenceSelection` (model y effort), con la misma identidad serializada proveedor/modelo validada por `modelIdentity` que ya utiliza Chat. No se crea otro catálogo. `InferenceTarget.location` expresa la ubicación del endpoint comprobada por el host; en E3.1 se devuelve `unknown` porque no existe todavía una clasificación de la ubicación efectiva. La selección de inferencia no designa la computadora que ejecutará herramientas.

`EnvironmentDescription` identifica el entorno y su clase. `local` es la identidad reservada y estable del entorno local de CAS. Futuras instancias remotas y carpetas tendrán UUID opacos asignados por Main y persistidos en SQLite. Los nombres, rutas y modelos no forman la identidad del entorno ni sustituyen esta resolución. Los tipos reservan SSH, Docker y remoto, sin registrar ni ofrecer instancias ficticias.

`ExecutionSelection` elige una referencia al entorno y, opcionalmente, a una carpeta. `FolderSelection` solo identifica una referencia. `FolderGrant` describe el futuro registro de autorización y revocación por carpeta. Ni la selección ni la mera posesión de un UUID prueban que una carpeta existe o que sea confiable. Los instantes de concesión y revocación se representan para persistencia futura. E3.1 no emite, conserva ni modifica concesiones.

`EnvironmentDescription.capabilities` informa soporte del host; `EnvironmentInspection.effectiveCapabilities` informa las capacidades efectivas para una selección. La separación permite intersectar soporte, autorización y estado en las siguientes etapas. E3.1 comunica lectura, escritura y ejecución de procesos como `unavailable` por `not-implemented`. Un estado desconocido no habilita operaciones. La inspección de una carpeta informa confianza desconocida y cero capacidades autorizadas. Ningún permiso depende del modelo elegido.

## Frontera IPC

El preload expone `desktop.environment` como puente tipado al canal `environment:request`. Electron Main usa la misma comprobación de origen y frame que Chat y el catálogo. En E3.1 la API admitía dos consultas de solo lectura:

- `{ action: 'snapshot' }` devuelve el entorno local y sus disponibilidades.
- `{ action: 'inspect', execution: { environmentId: 'local', folderId?: UUID }, inference?: { model, effort } }` valida referencias y devuelve una inspección conservadora. Los IDs de entornos aún inexistentes son rechazados.

El validador de E3.1 rechaza operaciones desconocidas y campos extra, entre ellos rutas, afirmaciones de confianza, permisos, comandos y ubicaciones de inferencia suministradas por el renderer. No llama al selector de carpetas, no abre rutas, no resuelve credenciales ni invoca Pi. Las respuestas no contienen rutas ni secretos. El contrato de consulta no crea un entorno operativo. El selector del prototipo mantiene sus consumidores; E3.2 incorpora la selección real descrita abajo. Los contratos y el runtime de Chat conservan sus formatos IPC, sus sesiones y sus controles aprobados.

## Pi FIRST y siguientes fronteras

En Pi 1.10.0, `createAgentSession` admite por separado `modelRuntime`, `model`, `thinkingLevel`, `cwd`, `sessionManager`, `resourceLoader` y selección de herramientas. La versión instalada exporta herramientas con operaciones inyectables, como `createReadTool`, y el mecanismo de confianza para carga de recursos de proyecto. Se reutilizarán en E3.4 según el alcance autorizado. `cwd` y el trust de Pi no implementan por sí solos aislamiento de procesos o permisos del sistema. Ver [SDK](https://docs.pi.dev/latest/sdk) y [seguridad de Pi](https://docs.pi.dev/latest/security).

En E3.1 se reserva la forma de los datos; SQLite y las migraciones de concesiones serán responsabilidad de E3.2/E3.3. E3.4 conectará operaciones restringidas y E3.5 comprobará el aislamiento efectivo de procesos y rutas de Windows. E3.6 integrará la UI. No se habilitan herramientas, comandos, Git, entornos remotos ni runtimes nuevos. El entorno local de ejecución sigue indisponible; esto es independiente del funcionamiento real de Chat y Ollama.

## Comprobación

La prueba específica `tests/environment.ts` verifica identidad estable, dos destinos de inferencia con la misma selección de ejecución, rechazo de referencias y campos inválidos, confianza desconocida, ausencia de capacidades autorizadas y no disponibilidad de operaciones pendientes. También comprueba compatibilidad de las solicitudes existentes de Chat. La integración IPC con el preload aislado se cubre en `tests/chat.ts`, junto con las regresiones de sesiones, modelos, razonamiento y adjuntos. El comando habitual `npm test` incluye ambas pruebas y el build.

## E3.2 — Selección y confianza persistente

Estado: aprobada por el usuario tras las pruebas automatizadas completas en Windows, incluyendo junctions reales, revisión documental y validación manual en temas claro y oscuro. Code, Duet y Proyectos conservan su condición de prototipos visuales. Chat real sigue usando su runtime y sesiones existentes.

- Main abre el selector nativo y resuelve la ruta absoluta mediante `realpath`. Comprueba identidad del directorio (dispositivo, inode y fecha de creación), accesibilidad y estabilidad de la ruta antes de registrar confianza. Una carpeta movida, sustituida o inaccesible queda indisponible hasta una nueva selección válida.
- La migración SQLite 3 crea `local_folders`, con UUID asignado por Main, ruta canónica e identidad únicas y fecha de confianza nullable. Las rutas heredadas no se importan como concesiones. Los alias de una misma ruta canónica reutilizan el registro. Cancelar el selector no crea registros; rechazar la confirmación deja un registro sin confianza y no cambia la selección de la interfaz.
- `environment:request` admite `select-folder` sin parámetros; Main selecciona la carpeta con el diálogo nativo y presenta «¿Confiás en esta carpeta?» mediante un modal compartido de CAS. La decisión responde a un token aleatorio de un solo uso, asociado exclusivamente a la selección pendiente; Main comprueba nuevamente la carpeta antes de persistirla y cancela la solicitud al recargar o cerrar la ventana. La inspección consulta la identidad y el estado actuales. El renderer no puede proporcionar rutas, decisiones de confianza ni capacidades mediante IPC. El selector anterior comparte la misma validación.
- La elección y la confianza persisten independientemente de sesiones, proveedores y modelos. Las capacidades autorizadas permanecen vacías y las operaciones de herramientas indisponibles. La confianza local no permite enviar archivos a proveedores externos.
- Pi 1.10.0 expone `cwd`, `resourceLoader`, `tools` y `ProjectTrustStore`; su confianza de proyecto controla la carga de recursos y puede heredarse de carpetas superiores. CAS conserva su decisión explícita por carpeta en SQLite y todavía no activa recursos, extensiones, skills ni MCP. No modifica la persistencia de confianza de Pi. El uso restringido de herramientas corresponde a E3.4.

Pruebas: migración desde v2, cancelación y rechazo, concesión y persistencia tras reapertura, alias y duplicados, rutas inválidas y sustituidas, inspección con distintos destinos de inferencia, rechazo de campos IPC y ausencia de capacidades operativas. La regresión de Chat conserva las sesiones, modelos, razonamiento y adjuntos. La integración visual completa y la revocación quedan para E3.6 y E3.3 respectivamente.

En Windows la prueba de alias intenta crear una junction. Si el entorno rechaza específicamente su creación con `EPERM`, informa el error y ejecuta las mismas verificaciones mediante un enlace simbólico real de directorio, incluyendo el rechazo del alias cuando su destino desaparece. Si tampoco puede crear ese enlace, la prueba falla. Para exigir la junction en una terminal normal, ejecutar `node dist-electron/environment-test.mjs --require-junction` después de `npm test`.

### Revisión de los editores de entorno

Los parches de Nuevo entorno y Editar entorno comparten los componentes de carpetas, nombre, máquina, memoria y variables. La administración de entornos de E3.2 cuenta con aprobación visual y funcional definitiva, incluidas las regresiones del selector y los editores en Electron. El selector muestra «Empezar desde cero» con icono de edición y check cuando no hay carpeta ni entorno seleccionado. Los entornos nombrados siguen siendo preferencias de interfaz en SQLite (`prefs.envs`, `prefs.envPins` y `defaults.env`). Las referencias `folderIds` y las preferencias de rama para worktree se conservan en el mismo registro de preferencias. El worktree todavía es una elección de prototipo. No se crea un nuevo esquema ni un ejecutor.

La consulta IPC `trusted-folders` obtiene exclusivamente carpetas concedidas y actualmente verificables desde `local_folders`. Los editores y el selector reutilizan estas referencias, incluso si no hay ningún entorno vinculado. Los metadatos de interfaz no prueban confianza y la selección no habilita herramientas. Se conserva la capacidad de volver a vincular una carpeta con referencia ausente. Las listas ficticias quedan fuera de los selectores de entornos y carpetas; se preservan las preferencias creadas por el usuario. Las conexiones remotas siguen visibles como pendientes.

Decisión aprobada para E3.3: convertir los entornos nombrados en entidades reales de SQLite con identificadores propios y estables, reutilizando el registro de carpetas y confianza de E3.2 mediante relaciones explícitas. Migrar las preferencias existentes de entornos, selección y favoritos preservando los datos del usuario y sin duplicar las concesiones de confianza. E3.3 sigue pendiente de autorización para comenzar; esta revisión conserva la arquitectura y el esquema actuales.
