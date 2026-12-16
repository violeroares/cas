# Icono de aplicación para Windows · Chris Agent Studio

Icon System 1.0.0. Icono oficial **salvia** aprobado por Chris: el logo aprobado (la C con el símbolo de código dentro) en blanco sobre una baldosa `#537B64` de radio 56/256. No se rediseña: estos archivos son derivados del SVG maestro. Este README no se empaqueta.

Ruta base: `docs/diseno/recursos-graficos/branding/app/`

## Archivos

| Archivo | Qué es | Uso |
|---|---|---|
| `icono-app.svg` | **SVG maestro** (viewBox 256) | Fuente de todo lo demás para 40 px o más |
| `icono-app-pequeno.svg` | **Variante para tamaños pequeños** (trazos 13/11, más gruesos) | Fuente para 16, 20, 24 y 32 px |
| `dist/icon.ico` | **ICO multirresolución**: 16, 20, 24, 32, 40, 48, 64 y 256 px (cada tamaño como PNG con transparencia dentro del ICO) | Ejecutable, instalador, desinstalador, barra de tareas, accesos directos |
| `dist/icono-app.ico` | Copia idéntica de `icon.ico` (nombre de la versión 1.0.0) | Se conserva por compatibilidad con las referencias anteriores |
| `dist/icono-app-16.png` … `-32.png` | PNG transparente de 16, 20, 24 y 32 px, desde la variante pequeña | Bandeja del sistema, favicon, listas |
| `dist/icono-app-40.png` … `-256.png` | PNG transparente de 40, 48, 64, 96, 128 y 256 px, desde el maestro | Ventana, Inicio, documentación |
| `dist/icono-app-512.png` | PNG transparente de 512 px, desde el maestro | Alta resolución: tiendas, instalador, documentación. No va dentro del ICO (Windows usa hasta 256 px) |

Tamaños pedidos y dónde están: 16, 24, 32, 48, 64, 128, 256 y 512 px como `dist/icono-app-<tamaño>.png`. Además hay 20, 40 y 96 px para las escalas de Windows del 125 %, 150 % y 250 %.

`icon.ico` sha256: `e1b3d6fef70e85bc2f992d2f55fdf88a86ebce25d43aac4685796439ee3848ac` (igual al de `icono-app.ico`).

## Distinción sobre fondos claros y oscuros

La baldosa salvia es opaca, así que el logo blanco nunca depende del fondo. Las esquinas redondeadas son transparentes.

| Contraste de la baldosa contra | Relación |
|---|---|
| Barra de tareas clara de Windows 11 (`#F3F3F3` / `#EEEEEE`) | 4,32:1 / 4,13:1 |
| Barra de tareas oscura (`#202020` / `#1C1C1C`) | 3,40:1 / 3,56:1 |
| Blanco / negro | 4,79:1 / 4,39:1 |
| Logo blanco sobre la baldosa | 4,79:1 |

Todo supera el mínimo de 3:1 para elementos gráficos (WCAG 1.4.11). Se revisó una vista ampliada de 16, 24, 32 y 48 px sobre las dos barras: la C y los chevrones se leen en todos los tamaños. Hasta 32 px se usa la variante pequeña, de trazos más gruesos.

## Integración (para OpenCode, cuando se autorice)

No se modifica código ni empaquetado en esta etapa. Pasos detallados en `docs/diseno/HANDOFF-ICON-SYSTEM.md` §8:

1. Copiar `dist/icon.ico` a `apps/desktop/build/icon.ico` desde el generador de recursos, byte a byte, y comprobar el sha256.
2. En `electron-builder.yml`: `win.icon`, `nsis.installerIcon`, `uninstallerIcon` e `installerHeaderIcon` apuntan a `build/icon.ico`.
3. En desarrollo, `BrowserWindow({ icon })` usa `build/icon.ico` solo si `!app.isPackaged`; `app.setAppUserModelId` igual al `appId` para que la barra de tareas agrupe y muestre el icono.
4. Si se necesita un PNG (bandeja, notificaciones), usar el de `dist/` del tamaño exacto: nunca escalar el de 512 hacia abajo para 16–32 px.
5. No usar las alternativas de `../alternativas/` en ningún recurso de distribución.

## Regenerar

Solo en el hilo de diseño y con aprobación de Chris: SVG → PNG con fondo transparente (variante pequeña hasta 32 px, maestro desde 40 px) → ICO con 16, 20, 24, 32, 40, 48, 64 y 256 px. Al regenerar, actualizar el hash de arriba.
