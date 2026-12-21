# CAS

## PI FIRST

Antes de implementar una funcionalidad, consultar la documentación oficial vigente de Pi y verificar sus APIs públicas y paquetes. Usar su implementación nativa para autenticación, catálogo, capacidades, razonamiento, sesiones, contexto, streaming y ejecución. No duplicar funcionalidades de Pi. Agregar adaptadores pequeños para Electron y complementar el descubrimiento solo donde Pi carezca de información.

Descubrir modelos y capacidades automáticamente. Conservar la identidad de cada instancia, proveedor y modelo, las preferencias y la procedencia de los datos. Representar como desconocidos los metadatos que no estén confirmados.

Mantener el runtime, la red y el almacenamiento de credenciales en el proceso principal. Usar un preload con IPC tipado, acotado y validado, aislamiento de contexto y Node deshabilitado en el renderer. No exponer secretos al renderer ni persistirlos sin cifrar. No importar perfiles anteriores ni enviar credenciales a fuentes de enriquecimiento.

Verificar build, pruebas relevantes, arranque de Electron y regresiones visuales. Las pruebas automatizadas usan credenciales ficticias y no realizan inferencia. Mantener la arquitectura simple y npm como gestor de paquetes.

Antes de diseñar, comprobar la versión instalada y distinguir lo que ofrecen sus APIs públicas, paquetes oficiales, herramientas, eventos y extensiones de ejemplo. Completar solo las capacidades que falten para CAS. Reutilizar servicios y componentes ya implementados y mantener una arquitectura común para Chat, Code, Duet y Proyectos. Cualquier dependencia nueva requiere justificación y aprobación expresa.

## UI FIRST

El prototipo y la interfaz aprobada constituyen la referencia visual de CAS. No eliminar, ocultar, simplificar, sustituir, reubicar ni rediseñar componentes visuales sin autorización expresa del usuario.

Implementar progresivamente las funcionalidades reales conservando la interfaz existente. Mantener los controles visuales de las funcionalidades pendientes, aunque deban quedar temporalmente deshabilitados. No simular operaciones reales exitosas desde esos controles.

Conservar dimensiones, espaciados, iconos, bordes, tipografías, menús, cabeceras, subcabeceras, composer y distribución general. Mantener los recursos gráficos, el comportamiento responsive, los controles de ventana y las regiones de arrastre. Cualquier cambio en estos elementos requiere autorización expresa.

Antes de finalizar una implementación, comprobar que la interfaz coincide con la versión aprobada en los modos claro y oscuro y corregir las regresiones visuales.

### Reutilización y evolución de la interfaz

El prototipo de Claude Desktop constituye la referencia visual y de experiencia de usuario de CAS, pero no implica que todas sus funcionalidades deban implementarse.

Antes de implementar cualquier nueva funcionalidad:

1. Revisar las pantallas, componentes y controles visuales existentes.
2. Identificar cuáles pueden reutilizarse directamente o adaptarse a las necesidades de CAS.
3. Priorizar la reutilización antes de crear nuevos componentes.
4. Si resulta necesario agregar, eliminar, modificar, sustituir o reorganizar elementos visuales, presentar la propuesta al usuario y esperar su aprobación.

La existencia de un componente visual no obliga a implementar la funcionalidad original de Claude Desktop. Puede reutilizarse para una funcionalidad propia de CAS, mantenerse pendiente o eliminarse con autorización expresa.

UI FIRST complementa UI LOCK y no lo reemplaza. Ninguna implementación funcional autoriza por sí misma cambios visuales.

### UI LOCK

La interfaz aprobada queda bloqueada durante la implementación funcional. Conectar la funcionalidad a sus elementos existentes sin cambiar colores, tamaños, posiciones, márgenes, iconos, textos, estilos ni distribución. No agregar, eliminar, sustituir, mover ni reorganizar controles, menús, opciones, pantallas o componentes por iniciativa propia. Adaptar la implementación al flujo de usuario y mantener los conceptos internos de arquitectura fuera de la interfaz. Si una funcionalidad requiere un cambio visual, detener ese cambio y consultar al usuario. Los cambios visuales solo están permitidos cuando el usuario los solicita expresamente.

Documentar como candidatas a adaptación o eliminación las funciones redundantes o dependientes de infraestructura propietaria. Consultar antes de modificarlas. Usar Claude Desktop como referencia de experiencia de usuario y preservar las funcionalidades aprobadas y sus flujos.

## REGRESSION FIRST

Conservar toda funcionalidad existente y aprobada durante las implementaciones posteriores. Antes de modificar un componente o servicio, identificar sus responsabilidades, funcionalidades y consumidores.

No eliminar, deshabilitar, reemplazar ni simplificar comportamientos funcionales existentes sin autorización expresa del usuario. Si una implementación requiere eliminar o modificar una funcionalidad aprobada, detener ese cambio y consultar al usuario.

Preferir modificaciones incrementales y acotadas. Evitar reescrituras completas y refactorizaciones ajenas al objetivo de la etapa.

Incorporar pruebas de regresión cuando se modifiquen funcionalidades compartidas. Antes de finalizar, revisar el diff para detectar eliminaciones o cambios funcionales involuntarios. Una implementación con regresiones sigue pendiente aunque la nueva funcionalidad opere correctamente.

## CLAUDE PARITY

Claude Desktop es la referencia visual, funcional y de experiencia de usuario de CAS. Las capturas, las pruebas comparativas y los comportamientos observados son especificaciones de referencia, no sugerencias. CAS debe funcionar como Claude Desktop, utilizando Pi y su propia arquitectura, con soporte para múltiples proveedores y modelos locales y en la nube.

- No conseguir autonomía debilitando la seguridad.
- No conseguir seguridad mediante autorizaciones indiscriminadas que impidan trabajar de forma autónoma.
- No considerar segura una operación únicamente por su nombre.
- No asumir que se conocen los mecanismos internos de seguridad de Claude Desktop.
- No introducir restricciones adicionales sin una justificación técnica concreta.
- No eliminar protecciones existentes para alcanzar la paridad funcional.
- Informar y consultar cualquier diferencia significativa que afecte la seguridad o la experiencia de usuario.

PI FIRST gobierna la implementación funcional, UI FIRST protege la interfaz aprobada, REGRESSION FIRST protege los comportamientos aprobados y CLAUDE PARITY fija la referencia de comportamiento. Los cuatro principios son obligatorios y complementarios. CLAUDE PARITY no autoriza por sí mismo cambios visuales.

## Confianza y ejecución local

Registrar, fijar, desfijar y quitar carpetas de la lista de Configuración son operaciones independientes de confianza. Quitar de la lista conserva la confianza, la selección de sesión, las relaciones con entornos y los archivos del disco. Seleccionar una carpeta para trabajar y confirmar su confianza una sola vez autoriza Local confiable para Code, Duet y Proyectos. Las carpetas ya confiables conservan ese alcance sin confirmaciones adicionales. Una revocación explícita retira también la autorización de ejecución; las carpetas revocadas o sin confianza requieren la confirmación original antes de trabajar. Una sesión puede seleccionar múltiples carpetas directamente; los entornos son configuraciones reutilizables. No introducir botones, pasos ni preferencias adicionales de autorización obligatoria.

Local confiable utiliza los permisos del usuario del sistema operativo y sus comandos pueden acceder a archivos fuera de la carpeta. Informar ese alcance en la confirmación de confianza y conservar las validaciones preventivas, supervisión y autorización centralizada en Main. Compartir contenido con proveedores externos requiere autorización independiente. Local aislado solo estará disponible cuando exista una frontera de seguridad validada experimentalmente, sin degradación automática a Local confiable.

## Persistencia de CAS

El prototipo original de Claude Desktop es la referencia visual y de experiencia de usuario. La arquitectura de datos evoluciona de forma independiente, reemplazando progresivamente los datos y servicios simulados por datos y servicios reales.

SQLite, mediante node:sqlite en Electron Main, es la fuente de verdad de los datos propios de CAS. Usar migraciones versionadas y transaccionales, claves foráneas y consultas preparadas. localStorage solo se lee durante la importación de perfiles heredados. Los ejemplos de demostración no se importan como datos reales.

PI FIRST también se aplica a la persistencia. Usar la persistencia nativa de Pi para lo que Pi administra y evitar registros duplicados. Las operaciones privilegiadas se ejecutan en Electron Main y se exponen mediante IPC tipado y validado. Las credenciales quedan fuera de SQLite y se guardan exclusivamente en el CredentialStore cifrado existente.

## Flujo de trabajo y control de cambios

Trabajar exclusivamente dentro del alcance aprobado para la etapa. Preservar los cambios del usuario y las modificaciones ajenas a la tarea. Mantener fuera del repositorio los archivos de configuración privada, las credenciales y los secretos.

Crear repositorios, ramas, worktrees o carpetas de trabajo adicionales solo con autorización. Los commits, push, pull requests, merges, publicaciones y despliegues requieren autorización expresa.

Ejecutar las pruebas pertinentes al alcance modificado y las regresiones de las funcionalidades afectadas. Aprovechar los resultados de las suites completas ya aprobadas cuando el código validado siga intacto.

Mantener actualizados el roadmap y la documentación técnica con las decisiones aprobadas. Comunicar de forma concisa los cambios, las validaciones, los resultados, los riesgos y las decisiones pendientes. El cierre de una etapa y el inicio de la siguiente requieren autorización del usuario.

## Prototipo HTML

`prototype/cas.html` es un laboratorio visual de diseño, no una segunda aplicación. Reproduce la interfaz actual de CAS con datos y ejecuciones simulados, y se mantiene según `prototype/SYNC.md` (referencia de CAS, correspondencia componente → sección, limitaciones).

- **Sincronía:** todo cambio visual o funcional aprobado que afecte a la interfaz de CAS se refleja también en el prototipo, en el mismo PR, y se actualiza la referencia de `SYNC.md`. El CSS de la sección 2 del HTML es el de CAS, copiado sin reescribir.
- **Experimentos:** los experimentos visuales (tipografías, tamaños, paletas, espaciados, layout) se hacen primero en el HTML, solo en la sección «EXPERIMENTOS», y no se trasladan a CAS sin aprobación expresa. Mientras tanto el prototipo puede adelantarse a CAS; esa diferencia se registra en `SYNC.md` y no se considera una regresión de CAS. Un experimento descartado se borra de esa sección.
- **Fidelidad:** el prototipo no inventa controles, textos ni etiquetas de simulación que CAS no tenga; las funciones que CAS mantiene deshabilitadas siguen deshabilitadas. No maneja credenciales ni secretos reales.
- **Autonomía:** el HTML es un único archivo que abre sin servidor, red ni dependencias externas (las bibliotecas que necesite se incluyen en el propio archivo).
- **Referencia de comportamiento:** el prototipo se ajusta primero a Claude Desktop, sin condicionarse por la implementación actual de CAS (que Pi o el runtime hoy no ofrezcan algo no limita al prototipo). Una vez aprobado por el usuario, CAS se adapta al prototipo y no al revés. Lo que las referencias no determinan se resuelve pidiendo al usuario una prueba concreta en Claude Desktop (prompt, modo y qué grabar), nunca eligiendo un comportamiento arbitrario; lo no confirmado se registra en `SYNC.md` y no se simula.
- **Fuera del build:** el prototipo no forma parte del build ni del instalador. Hoy no hay empaquetador configurado y Vite solo compila `index.html` y `src/`; cualquier configuración futura de empaquetado (electron-builder, Forge, `files`, `.npmignore` u otra) debe excluir `prototype/` y verificarse antes de publicar un instalador.
