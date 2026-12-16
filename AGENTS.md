# CAS

## PI FIRST

Antes de implementar una funcionalidad, consultar la documentación oficial vigente de Pi y verificar sus APIs públicas y paquetes. Usar su implementación nativa para autenticación, catálogo, capacidades, razonamiento, sesiones, contexto, streaming y ejecución. No duplicar funcionalidades de Pi. Agregar adaptadores pequeños para Electron y complementar el descubrimiento solo donde Pi carezca de información.

El prototipo es la referencia visual. Conservar navegación, layout, recursos gráficos, temas, comportamiento responsive y controles de ventana. Mantener las regiones de arrastre libres de controles.

Descubrir modelos y capacidades automáticamente. Conservar la identidad de cada instancia, proveedor y modelo, las preferencias y la procedencia de los datos. Representar como desconocidos los metadatos que no estén confirmados.

Mantener el runtime, la red y el almacenamiento de credenciales en el proceso principal. Usar un preload con IPC tipado, acotado y validado, aislamiento de contexto y Node deshabilitado en el renderer. No exponer secretos al renderer ni persistirlos sin cifrar. No importar perfiles anteriores ni enviar credenciales a fuentes de enriquecimiento.

Verificar build, pruebas relevantes, arranque de Electron y regresiones visuales. Las pruebas automatizadas usan credenciales ficticias y no realizan inferencia. Mantener la arquitectura simple y npm como gestor de paquetes.

## Persistencia de CAS

El prototipo original de Claude Desktop es la referencia visual y de experiencia de usuario. La arquitectura de datos evoluciona de forma independiente, reemplazando progresivamente los datos y servicios simulados por datos y servicios reales.

SQLite, mediante node:sqlite en Electron Main, es la fuente de verdad de los datos propios de CAS. Usar migraciones versionadas y transaccionales, claves foráneas y consultas preparadas. localStorage solo se lee durante la importación de perfiles heredados. Los ejemplos de demostración no se importan como datos reales.

PI FIRST también se aplica a la persistencia. Usar la persistencia nativa de Pi para lo que Pi administra y evitar registros duplicados. Las operaciones privilegiadas se ejecutan en Electron Main y se exponen mediante IPC tipado y validado. Las credenciales quedan fuera de SQLite y se guardan exclusivamente en el CredentialStore cifrado existente.
