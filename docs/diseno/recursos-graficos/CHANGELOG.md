# CHANGELOG · Chris Agent Studio Icon System

## 1.0.0 · derivados de distribución ampliados · 10 dic 2026

Sin cambios de geometría ni de versión de los recursos: el icono oficial salvia y su variante pequeña siguen iguales.
- Nuevo `branding/app/dist/icono-app-512.png` (desde `icono-app.svg`; el proceso reproduce el PNG de 256 px existente píxel a píxel).
- Nuevo `branding/app/dist/icon.ico`, copia exacta de `icono-app.ico` con el nombre que usa la configuración de Windows (16, 20, 24, 32, 40, 48, 64 y 256 px; hasta 32 px desde la variante pequeña).
- Nuevo `branding/app/README.md`: inventario, rutas, hashes, usos y validación sobre la barra de tareas clara y oscura.

## 1.0.0 · 10 dic 2026 (oficial)

Aprobado por Chris como versión oficial. Consolida el candidato 1.0.0-rc.1 sin cambios de diseño.

**Iconos** (`icons/`: 102 = 101 vigentes + `inbox` reservado)
- Redibujados en la ronda 1: `search`, `chat`, `clock`, `info`, `alert`, `refresh`, `history`, `trash`, `edit`, `bell`, `artifacts`, `filter`.
- Redibujados en la ronda 2: `bulb`, `flag`, `wand`, `update`, `compress`.
- Nuevos: `tasks` (sección Tareas, antes `clock`), `plugins` (sección Plugins, antes `plug`), `modeChat`, `modeWork`, `modeCode` (familia de modos) y `ram` (antes `memory`).
- Alias obsoletos, solo en el manifiesto (se eliminan en 2.0.0): `memory` → `ram`, `puzzle` → `plugins`, `work` → `modeWork`. `inbox` sigue reservado.
- Se mantienen sin cambios, con justificación registrada, los 25 controles universales y los 21 iconos de convención clara.
- Mapa semántico oficial: 25 conceptos, un icono cada uno (`manifest.json` → `conceptos`).

**Ilustraciones** (`illustrations/`: 12, todas en grilla 96 con extremos redondeados)
- Las 8 de R0 (projects, artifacts, agents, tasks, plugins, skills, engines, memory) suman extremos y uniones redondeados, con los mismos trazados.
- `security` y `search` reemplazan a las de V2.3 (grilla 120). `conversations` y `connectors` son nuevas.
- La carpeta deja de tener subcarpetas: nombres en inglés y planos, como los iconos.

**Marca** (`branding/`)
- Nuevo `logo-pequeno.svg` (16–24 px, trazos 10/8).
- **Icono oficial de Windows: salvia** (`branding/app/icono-app.svg` + `icono-app-pequeno.svg` para ≤ 32 px). Derivados en `branding/app/dist/`: PNG de 16, 20, 24, 32, 40, 48, 64, 96, 128 y 256 px, e `icono-app.ico` (16–256 px; hasta 32 px desde la variante pequeña).
- Alternativas conservadas y no oficiales: `branding/alternativas/icono-app-claro*.svg`, `icono-app-oscuro*.svg`.

**Convenciones**: estados, tamaños (mínimo 13 px), accesibilidad, mantenimiento, fuente única y exclusión de producción documentados en `ICON-SYSTEM.md`.

**Archivo histórico**
- `historico/0.9.0/icons/`: los 17 iconos redibujados en su versión anterior + `memory`, `puzzle` y `work`.
- `historico/0.9.0/illustrations/`: `r0/` (8, extremos rectos), `v23/` (seguridad, búsqueda) y `v2-artesanales/` (10).
- `historico/1.0.0-rc.1/propuestas/`: los archivos de propuesta tal como se revisaron.

**Prevalencia**: en recursos gráficos, el Icon System 1.0.0 prevalece sobre los prototipos V1, V2.2 y V2.3, que no se modifican.

## 1.0.0-rc.1 · 10 dic 2026 (candidato)

**Ronda 1 · dirección aprobada por Chris**
- 14 propuestas de iconos: search, chat, clock, tasks (nuevo), info, alert, refresh, history, trash, edit, bell, artifacts, plugins (nuevo) y filter.
- Ilustraciones: extremos redondeados para el conjunto de R0. Además, seguridad y búsqueda en la grilla 96, y conversaciones y conectores nuevas.
- Marca: logo pequeño (≤ 24 px) e icono de aplicación claro y oscuro (con un borde fino de 1 px).

**Ronda 2**
- Familia de modos: `modeChat`, `modeWork`, `modeCode`. `chat` y `code` quedan para conversación y bloques de código; `work` pasa a obsoleto.
- Revisión de los 60 estándar sin adaptar: 25 se mantienen por ser controles universales, 21 por convención clara, 9 ya tenían propuesta en la ronda 1 y 5 reciben una nueva: `bulb`, `flag`, `wand`, `update` y `compress`.
- Mapa semántico: 25 conceptos con un único icono. Alias obsoletos: `memory` → `ram`, `puzzle` → `plugins`, `work` → `modeWork`. `inbox` queda reservado.
- Icono de aplicación salvia (recomendado) y variantes pequeñas (≤ 32 px) de las tres baldosas.
- Catálogo: vistas a 13 y 15 px, estados, modos, mapa semántico y validación en el escritorio, la barra de tareas y el menú Inicio de Windows.

## 0.9.0 · 10 dic 2026 (línea base)
- Inventario de V2.3 + R0: 99 iconos, 8 ilustraciones de R0, 2 de V2.3, 10 artesanales de V2 (histórico) y el logo con sus variantes de tema.
