# E3.1 — Contratos compartidos de entornos y capacidades

Estado de E3.1 en `feat/e3-shared-infrastructure`: aprobada tras revisión documental y validación manual de Chat real. Base `main`, `e885297e26ddbea95b23a20fdbfd220862a911c7`. Sigue las decisiones D1–D7 de [Proyectos](proyectos.md) y el [roadmap](../ROADMAP.md#e3--infraestructura-compartida).

## API y responsabilidades

La inferencia usa `InferenceSelection` (model y effort), con la misma identidad serializada proveedor/modelo validada por `modelIdentity` que ya utiliza Chat. No se crea otro catálogo. `InferenceTarget.location` expresa la ubicación del endpoint comprobada por el host; en E3.1 se devuelve `unknown` porque no existe todavía una clasificación de la ubicación efectiva. La selección de inferencia no designa la computadora que ejecutará herramientas.

`EnvironmentDescription` identifica el entorno y su clase. `local` es la identidad reservada y estable del entorno local de CAS. Futuras instancias remotas y carpetas tendrán UUID opacos asignados por Main y persistidos en SQLite. Los nombres, rutas y modelos no forman la identidad del entorno ni sustituyen esta resolución. Los tipos reservan SSH, Docker y remoto, sin registrar ni ofrecer instancias ficticias.

`ExecutionSelection` elige una referencia al entorno y, opcionalmente, a una carpeta. `FolderSelection` solo identifica una referencia. `FolderGrant` describe el futuro registro de autorización y revocación por carpeta. Ni la selección ni la mera posesión de un UUID prueban que una carpeta existe o que sea confiable. Los instantes de concesión y revocación se representan para persistencia futura. E3.1 no emite, conserva ni modifica concesiones.

`EnvironmentDescription.capabilities` informa soporte del host; `EnvironmentInspection.effectiveCapabilities` informa las capacidades efectivas para una selección. La separación permite intersectar soporte, autorización y estado en las siguientes etapas. E3.1 comunica lectura, escritura y ejecución de procesos como `unavailable` por `not-implemented`. Un estado desconocido no habilita operaciones. La inspección de una carpeta informa confianza desconocida y cero capacidades autorizadas. Ningún permiso depende del modelo elegido.

## Frontera IPC

El preload expone `desktop.environment` como puente tipado al canal `environment:request`. Electron Main usa la misma comprobación de origen y frame que Chat y el catálogo. La API admite dos consultas de solo lectura:

- `{ action: 'snapshot' }` devuelve el entorno local y sus disponibilidades.
- `{ action: 'inspect', execution: { environmentId: 'local', folderId?: UUID }, inference?: { model, effort } }` valida referencias y devuelve una inspección conservadora. Los IDs de entornos aún inexistentes son rechazados.

El validador rechaza operaciones desconocidas y campos extra, entre ellos rutas, afirmaciones de confianza, permisos, comandos y ubicaciones de inferencia suministradas por el renderer. No llama al selector de carpetas, no abre rutas, no resuelve credenciales ni invoca Pi. Las respuestas no contienen rutas ni secretos. El contrato de consulta no crea un entorno operativo. El selector actual del prototipo mantiene sus consumidores y todavía no concede acceso. Los contratos y el runtime de Chat conservan sus formatos IPC, sus sesiones y sus controles aprobados.

## Pi FIRST y siguientes fronteras

En Pi 1.10.0, `createAgentSession` admite por separado `modelRuntime`, `model`, `thinkingLevel`, `cwd`, `sessionManager`, `resourceLoader` y selección de herramientas. La versión instalada exporta herramientas con operaciones inyectables, como `createReadTool`, y el mecanismo de confianza para carga de recursos de proyecto. Se reutilizarán en E3.4 según el alcance autorizado. `cwd` y el trust de Pi no implementan por sí solos aislamiento de procesos o permisos del sistema. Ver [SDK](https://docs.pi.dev/latest/sdk) y [seguridad de Pi](https://docs.pi.dev/latest/security).

En E3.1 se reserva la forma de los datos; SQLite y las migraciones de concesiones serán responsabilidad de E3.2/E3.3. E3.4 conectará operaciones restringidas y E3.5 comprobará el aislamiento efectivo de procesos y rutas de Windows. E3.6 integrará la UI. No se habilitan herramientas, comandos, Git, entornos remotos ni runtimes nuevos. El entorno local de ejecución sigue indisponible; esto es independiente del funcionamiento real de Chat y Ollama.

## Comprobación

La prueba específica `tests/environment.ts` verifica identidad estable, dos destinos de inferencia con la misma selección de ejecución, rechazo de referencias y campos inválidos, confianza desconocida, ausencia de capacidades autorizadas y no disponibilidad de operaciones pendientes. También comprueba compatibilidad de las solicitudes existentes de Chat. La integración IPC con el preload aislado se cubre en `tests/chat.ts`, junto con las regresiones de sesiones, modelos, razonamiento y adjuntos. El comando habitual `npm test` incluye ambas pruebas y el build.
