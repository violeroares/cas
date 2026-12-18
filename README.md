# Chris Agent Studio

CAS usa Pi 1.10.0 para configurar proveedores, resolver autenticación y descubrir modelos. Chat usa sesiones y generación reales de Pi, con razonamiento y adjuntos. Code utiliza sesiones reales de Pi con lectura y edición local autorizadas; terminal, Git y worktrees quedan pendientes. Duet conserva su flujo simulado. Proyectos tiene gestión básica de prototipo y selección de contexto inicial; su coordinador y sus hilos todavía se simulan.

En Windows con Node.js 22.19 o posterior:

```powershell
npm ci
npm start
npm test
```

`npm run dev` inicia Electron con recarga del renderer.

## Probar con proveedores reales

1. Abrí Configuración con **Ctrl+,** y entrá en **Proveedores**.
2. Desplegá un proveedor de Pi y elegí **Clave de API** u **OAuth**, según las opciones que ofrezca. Para OAuth, abrí el navegador desde CAS y completá las instrucciones del proveedor.
3. Para Ollama, LM Studio u otro servidor compatible, elegí **Agregar proveedor** y seleccioná el tipo de servidor. Luego ingresá la URL base de la API, por ejemplo `http://127.0.0.1:11434/v1`. El catálogo se consulta al guardar. Si el servidor exige una clave, guardala desde la fila del proveedor y volvé a comprobar la conexión.
4. Entrá en el proveedor y habilitá los que quieras usar en su pestaña **Modelos**. Elegí un predeterminado en **Configuración → General**. Abrí un selector en Chat, Code, Duet o Proyectos. El submenú **Esfuerzo** muestra los niveles que confirma Pi o que anuncia Ollama en sus metadatos. CAS recuerda el esfuerzo por modelo.
5. Probá desactivar un proveedor o cerrar sesión. El modelo seleccionado debe conservar su identidad y quedar marcado como no disponible.

CAS usa un perfil independiente en `%APPDATA%\Chris Agent Studio CAS`. Para repetir la prueba desde cero en la misma cuenta de Windows, cerrá CAS y mové ese directorio a una ubicación de respaldo antes de volver a abrirlo.

Para la navegación del prototipo, **Ctrl+K** abre Buscar, **Ctrl+B** cambia la barra lateral, **Ctrl+.** abre el panel lateral y **Ctrl+N** crea una sesión.

## Catálogo y credenciales

El catálogo y el estado de disponibilidad de proveedores nativos provienen de [Pi ModelRuntime](https://pi.dev/docs/latest/sdk). CAS activa las credenciales guardadas en su perfil y las cifra mediante Electron y DPAPI. Las verificaciones de las claves se realizan contra las APIs oficiales de Anthropic, OpenAI, Gemini y DeepSeek. En otros proveedores, la disponibilidad puede basarse en el catálogo y en que Pi resuelva una credencial. La disponibilidad en un listado no garantiza permiso para inferencia.

Los endpoints compatibles aportan el listado mediante `/models`. [Ollama](https://docs.ollama.com/api/show) y [LM Studio](https://lmstudio.ai/docs/developer/rest/list) pueden aportar metadatos adicionales. CAS etiqueta como desconocidos los campos sin evidencia. Las capacidades del modelo local pueden diferir de las disponibles con el protocolo compatible. Basalt y Strata requieren un endpoint compatible que publique modelos. Las pruebas automáticas usan un servidor y una clave ficticios y no realizan inferencia.

## Persistencia desde E1.6

CAS guarda la configuración en `cas.sqlite` dentro del perfil existente. Las credenciales cifradas y los archivos propios de Pi conservan sus ubicaciones. La primera apertura importa el JSON anterior y el almacenamiento de la app compilada y del servidor local de desarrollo. Ante un conflicto de preferencias entre orígenes, tiene prioridad la aplicación compilada. Las selecciones no conflictivas se conservan. Los datos que CAS ya guardó en SQLite tienen prioridad por sobre los datos heredados.

Los archivos originales se conservan para recuperación y ya no reciben escrituras de CAS. Las conversaciones recuperadas conservan las entradas del usuario. Las respuestas y ejecuciones simuladas no se convierten en historial real de Pi. Los proyectos y tareas aportados por el usuario siguen siendo datos del prototipo en esta etapa.

### Límites de persistencia

- **CAS** usa `node:sqlite` de Electron en el proceso principal. Los repositorios guardan la configuración de proveedores e instancias, las preferencias de modelos, los metadatos locales y el estado de ventana. Las migraciones numeradas se ejecutan en transacciones y registran cada origen importado.
- **Pi** conserva sus archivos de configuración y caché en `pi-cas-v1`. CAS usa el almacén cifrado `pi-cas-v1/credentials.bin` para las credenciales que gestiona Pi. SQLite y el renderer no reciben los secretos del almacén.

## Estado de las etapas

| Etapa | Estado | Alcance |
| --- | --- | --- |
| E0 | Cerrada | Prototipo Electron y reglas PI FIRST. |
| E1 | Cerrada y aprobada | Proveedores, autenticación, descubrimiento de modelos, capacidades, esfuerzo, selección y persistencia SQLite. Validación manual completada. |
| E2.1 | Cerrada y aprobada | Chat real mediante Pi, sesiones, streaming, cancelación, reintentos y alternativas. |
| E2.3 | Aprobada e integrada | Estados de ejecución, cronómetro y bloques nativos de razonamiento en streaming. |
| E2.4 | Aprobada e integrada | Adjuntos reales en Chat, vista previa, copias e historial de Pi. |
| PR #4 | Mejora de prototipo integrada | Menú de contexto inicial del modal Nuevo proyecto. Selecciona referencias, sin importar contenido ni conceder permisos de ejecución. |

El perfil local de CAS se administra en Configuración → Cuenta. Nombre, nombre preferido, saludo y actividad profesional se conservan en SQLite; la foto se selecciona en Electron Main y se guarda como miniatura PNG de 256 × 256 mediante la misma base. La identidad es opcional, de uso exclusivamente local e independiente de las credenciales y autenticación de Pi. Su validación manual fue aprobada en ambos temas, incluyendo persistencia y administración de la fotografía.

El [roadmap general](ROADMAP.md#orden-aprobado-de-implementación) registra los commits de integración y el orden aprobado E3–E17. La [especificación de Proyectos](docs/proyectos.md) consolida D1–D7. Los [contratos y servicios de infraestructura](docs/infraestructura-compartida.md) de E3.1–E3.4 y E3.5.1 están aprobados e integrados. E3.5.2 está implementada y pendiente de validación manual definitiva; E3.5.3–E3.5.5 están cerradas y aprobadas. E3.6 integra la preparación compartida de ejecución, con autorización de destino preparada y validación manual pendiente. Se conserva Local confiable mediante una única confianza por carpeta, Local aislado sigue indisponible y las herramientas de agentes permanecen deshabilitadas hasta las etapas autorizadas.

## Chat real

Con un proveedor y un modelo habilitados, abrí un Chat nuevo, elegí el modelo y su esfuerzo y enviá un mensaje. El botón **Detener** cancela la respuesta en curso. Podés pegar, elegir o arrastrar hasta cuatro adjuntos, con un límite total de 12 MiB. Chat envía imágenes PNG, JPEG, GIF y WebP de hasta 5 MiB cada una a modelos que declaran entrada de imágenes. También envía archivos UTF-8 de hasta 64 KiB en formatos TXT, Markdown, CSV, TSV, JSON, YAML, XML y LOG como texto del mensaje. PDF, Office y otros formatos que requieren extracción o conversión quedan pendientes.

Pi guarda los adjuntos con el mensaje para el historial y los reintentos. Si cambiás de proveedor o endpoint, abrí un Chat nuevo para evitar reenviar los adjuntos de la conversación anterior. Cuando se rechaza el envío, el Composer conserva el borrador y los archivos para que puedas corregirlo.

Cada adjunto se abre en una vista previa de solo lectura, tanto en el Composer como en el historial. Los documentos muestran su texto en tipografía monoespaciada (Markdown con el renderizador del chat y la opción **Texto original**) y las imágenes admiten zoom, ajuste a la ventana y navegación entre las imágenes del mismo mensaje o borrador. **Guardar una copia** abre el diálogo del sistema para que elijas dónde guardarla. El historial usa el contenido que guardó Pi, no el archivo original. Al pegar un texto de 4000 caracteres o 60 líneas en adelante, Chat lo agrega como «Texto pegado.txt» en lugar de insertarlo en el mensaje (el umbral está en `src/chat-contract.ts`). Si no se puede adjuntar, el texto se pega en el mensaje y se explica el motivo.

Los chats nuevos muestran provisionalmente el primer mensaje. Tras la primera respuesta satisfactoria, CAS solicita una única vez un título breve al mismo modelo mediante ModelRuntime, en segundo plano y sin herramientas. Pi conserva el nombre y el registro del intento en la sesión; el título se refleja en encabezado, barra lateral y biblioteca. Los títulos manuales tienen prioridad y un fallo conserva el provisional.

Pi guarda el historial en `pi-cas-v1/chat/sessions` dentro del perfil de CAS. SQLite conserva la referencia y los metadatos de la conversación. Chat inicia sin herramientas cuando no hay carpetas seleccionadas. En Proyecto o carpeta se pueden seleccionar varias carpetas, consultar su ruta y establecer una predeterminada. Permitir autoriza la sesión hasta cerrar CAS y Permitir siempre reutiliza la confianza persistente de E3. Manual solicita aprobación para cada herramienta nueva dentro del ámbito y destino vigentes, muestra el archivo solicitado en las lecturas y mantiene el indicador «Esperando autorización» hasta recibir la decisión; Automático permite las operaciones autorizadas. Esta entrega habilita las herramientas nativas `read`, `ls` y `find` mediante los adaptadores E3 y verifica el destino antes de cada llamada a Pi. La revocación cancela la ejecución afectada. El historial con contexto de carpetas exige conservar su destino y alcance; al reducirlo o cambiar de proveedor se requiere una conversación nueva. Local confiable conserva sus límites preventivos de Windows. La edición, terminal, extensiones, MCP, skills y proyectos reales quedan pendientes.
