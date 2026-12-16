# Chris Agent Studio Icon System

Versión: **1.0.0** (oficial, 10 dic 2026) · Estado: aprobado por Chris como sistema gráfico oficial de la app.
Catálogo: [`catalogo.html`](catalogo.html) · Registro: [`manifest.json`](manifest.json) · Historial: [`CHANGELOG.md`](CHANGELOG.md) · Inventario y hallazgos: [`../INVENTARIO-GRAFICO.md`](../INVENTARIO-GRAFICO.md) · Integración en la app: [`../HANDOFF-ICON-SYSTEM.md`](../HANDOFF-ICON-SYSTEM.md).

El Icon System es el sistema gráfico oficial de Chris Agent Studio: iconos funcionales, ilustraciones, logo e icono de aplicación. **En materia de recursos gráficos prevalece sobre los prototipos V1, V2.2 y V2.3**, que se conservan intactos como referencia histórica de la interfaz. Cuando un prototipo y este sistema difieran en un icono, una ilustración o una pieza de marca, vale este sistema.

## 1. Principios

1. **Claridad primero.** Un icono se reconoce a 16 px antes de tener personalidad. Los controles universales conservan su forma convencional: chevrones, x, +, ✓, flechas, reproducir, pausa, detener, maximizar y minimizar.
2. **Personalidad con medida.** El rasgo de la casa es el **arco abierto** del logo, más los **destellos de cuatro puntas** y los **radios suaves**. Se usa solo donde suma. No es obligatorio y no hay irregularidades artificiales.
3. **Un concepto, un icono.** Cada concepto tiene un único icono y cada icono significa una sola cosa (mapa semántico en `manifest.json` → `conceptos` y en el catálogo).
4. **Familias.** Los iconos hermanos comparten construcción: modos (`modeChat`, `modeWork`, `modeCode`), arcos (`search`, `clock`, `info`, `refresh`, `history`, `update`) y paneles (`sidebar`, `panelR`, `panelB`).
5. **Base fija.** Logo principal, paleta, grilla de 24 y trazo de 1,6 no cambian sin una versión mayor aprobada.

## 2. Especificación técnica

| Tipo | Especificación |
|---|---|
| Icono funcional | `viewBox="0 0 24 24"`, área viva de unos 17×17, trazo 1,6 `currentColor`, extremos y uniones redondeados, sin relleno (excepción documentada: `stop`; trazo 2,6 en `more`). Contenedores con radio 2; familia de modos con radio 4,5. |
| Tamaños | 13 (`.xs`, mínimo), 15 (`.sm`), 16 (selector con texto), 18 (`.ic`, listas y menús), 20 (cabecera y compositor), 24 y 32 (vistas grandes). Todo icono nuevo se revisa en los siete tamaños y en ambos temas. |
| Estados | Normal `--ink2` · hover `--hover` + `--ink` · seleccionado `--sel` + `--ink` (modo activo en `--acc`) · deshabilitado opacidad 0,45 · ejecución: punto `--acc` que pulsa (sin animación con `prefers-reduced-motion`) · error `--err` + punto. **El icono no cambia de forma según el estado.** |
| Ilustración | `viewBox="0 0 96 96"`, contorno 2,4, detalle 2,2, **extremos y uniones redondeados**, solo tokens `--ill-ink`, `--ill-fill`, `--acc`, `--on-acc`, con respaldo (`#2B2C29`, `#ECEAE3`, `#537B64`, `#FFFFFF`). Se usa a 96 px (80 px en contenedores ≤ 480 px). |
| Logo | Trazos exactos de `branding/logo.svg` (arco 8, chevrones 5). Para 16–24 px, `branding/logo-pequeno.svg` (trazos 10/8). Margen libre del 25 %. |
| Icono de aplicación | **Oficial: salvia** (`branding/app/icono-app.svg`, baldosa `#537B64` de radio 56/256, logo blanco). Hasta 32 px se usa `icono-app-pequeno.svg` (trazos 13/11). Derivados listos en `branding/app/dist/` (PNG 16–512, `icon.ico` para Windows e `icono-app.ico`, idéntico). Inventario y rutas: [`branding/app/README.md`](branding/app/README.md). Contraste: 4,1:1 sobre la barra de tareas clara, 3,4:1 sobre la oscura, logo sobre baldosa 4,8:1. |
| Alternativas de marca | `branding/alternativas/icono-app-claro*.svg` e `icono-app-oscuro*.svg`. Se conservan como variantes de marca para usos futuros (por ejemplo, material impreso o fondos de color). **No son el icono de Windows y no se distribuyen.** |

## 3. Fuente única de verdad

- **Geometría:** `icons/<nombre>.svg`, `illustrations/<nombre>.svg` y `branding/**`. Un archivo por recurso vigente. No existe otra copia «oficial».
- **Metadata:** `manifest.json` guarda nombre, propósito, categorías, estado, versión, cambio, adopción en la app, alias, reservados, conceptos y exclusiones de producción.
- **Derivados:** el catálogo, `icons.tsx`, `Illustrations.tsx`, el `.ico` y cualquier recurso de distribución se **generan** desde esas fuentes, nunca al revés. Una prueba de paridad en la app garantiza que lo generado coincide con los SVG (ver el handoff).
- **Nombres:** camelCase en inglés, semánticos e iguales en el archivo, el manifiesto y el código (`<Icon name="modeChat" />`).
- **Alias:** existen **solo en `manifest.json` → `alias`**. No hay SVG con nombre obsoleto en `icons/`; el dibujo anterior se conserva en `historico/0.9.0/icons/`. La app no acepta un alias como nombre válido: lo migra.

## 4. Estructura de carpetas

```
recursos-graficos/
├── ICON-SYSTEM.md · CHANGELOG.md · manifest.json · catalogo.html
├── icons/                     102 iconos (101 vigentes + inbox reservado)
├── illustrations/             12 ilustraciones vigentes (grilla 96)
├── branding/
│   ├── logo.svg · logo-pequeno.svg · logo-tema-claro.svg · logo-tema-oscuro.svg
│   ├── app/                   icono oficial de Windows (salvia) + variante pequeña
│   │   └── dist/              PNG 16–512, icon.ico (= icono-app.ico)
│   └── alternativas/          icono-app claro y oscuro (no oficiales)
├── propuestas/                vacía en 1.0.0; aquí entran las propuestas futuras
└── historico/
    ├── 0.9.0/                 piezas reemplazadas en 1.0.0 (iconos e ilustraciones)
    └── 1.0.0-rc.1/propuestas/ los archivos de propuesta tal como se revisaron
```

Las carpetas `illustrations/r0`, `v23` y `v2-artesanales` y las subcarpetas de `propuestas/` pueden quedar vacías en disco (el entorno no permite borrar). Git no versiona carpetas vacías.

## 5. Estados de un recurso

| Estado | Dónde vive | Se puede usar en la app |
|---|---|---|
| `propuesta` | `propuestas/…/<nombre>-propuesta.svg` | No |
| `vigente` | `icons/`, `illustrations/`, `branding/` (salvo `alternativas/`) | Sí |
| `reservado` | `icons/` (hoy: `inbox`) | No, hasta que exista el concepto y se apruebe su uso |
| `alternativa` | `branding/alternativas/` | No en la app ni en la distribución; solo usos de marca autorizados |
| `obsoleto` | solo como alias en `manifest.json` | No: la app migra al nombre nuevo. El alias se elimina en la siguiente versión mayor (2.0.0) |
| `historico` | `historico/<versión>/` | No: referencia. Nunca se empaqueta |

## 6. Versionado (SemVer del sistema)

- **MAYOR:** se quita o se renombra un icono, o cambia su significado.
- **MENOR:** iconos, variantes o ilustraciones nuevos, compatibles con lo anterior.
- **PARCHE:** ajuste de trazado sin cambio de significado ni de nombre (alineación óptica, nodos).
- **Historial:** 0.9.0 = V2.3 + R0 (línea base). 1.0.0-rc.1 = candidato revisado. **1.0.0 = primera versión oficial** (10 dic 2026).
- Cada versión deja una entrada en `CHANGELOG.md`. Cada recurso lleva `version` (la última en que cambió) en el manifiesto.

## 7. Mantenimiento

1. **Pedido.** Antes de dibujar, buscar el concepto en el catálogo y en el mapa semántico. Si existe, se reutiliza.
2. **Propuesta.** El SVG va a `propuestas/` con el sufijo `-propuesta`, con su entrada `propuesta` en el manifiesto y su vista en el catálogo (13–32 px, claro y oscuro, estados).
3. **Revisión.** Se comprueban la grilla, el trazo, la legibilidad a 13 px, el choque con otros iconos y el contraste en ambos temas.
4. **Aprobación.** Solo Chris aprueba. Al aprobarse:
   - el archivo se mueve a `icons/` (o `illustrations/`, `branding/`) sin el sufijo;
   - el reemplazado va a `historico/<versión anterior>/`;
   - el manifiesto cambia a `vigente` y registra `version` y `cambio`;
   - se sube la versión del sistema y se anota en el CHANGELOG;
   - se regenera el catálogo.
5. **Adopción.** Portar el cambio a la app es una tarea aparte, en su etapa y su rama, ejecutando el generador y la prueba de paridad. Nunca se hace dentro de un worktree ajeno.

## 8. Uso por desarrolladores y agentes

- Usar siempre `<Icon name>` (o el helper equivalente) con un nombre del manifiesto. **No dibujar SVG en línea**, no copiar trazados ni importar sets externos (Lucide, Material, etc.).
- Respetar el significado del mapa semántico. Si el concepto no existe, abrir una propuesta en el hilo de diseño: no reutilizar «el más parecido».
- No cambiar el trazo, el relleno ni las proporciones por CSS. El color sale solo de `currentColor` y de los tokens.
- Un nombre inexistente **no** se dibuja como otro icono: el tipo lo impide en compilación y, en ejecución, se informa el error en desarrollo (sin fallback silencioso).
- Los agentes que generen interfaz leen `manifest.json` antes de elegir un icono y citan el nombre que usaron.
- **Accesibilidad:** los iconos decorativos llevan `aria-hidden="true"`; los botones que solo tienen icono llevan `aria-label` y tooltip; el estado nunca se comunica solo con color (el punto de ejecución o error acompaña a un texto o `aria-label`); contraste mínimo 3:1 del icono contra su fondo en ambos temas.
- Todo lo que está en `historico/`, `propuestas/`, `branding/alternativas/`, `catalogo.html` y los `.md` queda **fuera del empaquetado de producción** (lista en `manifest.json` → `exclusion_produccion`).

## 9. Próximos pasos

1. Chris versiona `docs/diseno/` en el repositorio (hoy está sin seguimiento), para que el worktree de R1 pueda leer el sistema.
2. R1-UX.1 integra el sistema en la app siguiendo [`../HANDOFF-ICON-SYSTEM.md`](../HANDOFF-ICON-SYSTEM.md).
3. Pendientes fuera de 1.0.0 (versión menor, cuando una etapa los necesite): icono de la bandeja del sistema, ilustraciones de error o motor sin conexión y de carpeta de trabajo vacía.
