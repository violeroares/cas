import type { Conv, Project } from './types'
export const USER = { name: 'Chris', initials: 'C', plan: 'Pro', email: 'chris@example.com' }
export const MODELS = [
  { id: 'fable-5-2', name: 'Fable 5.2', desc: 'Para tus desafíos más difíciles', credits: true },
  { id: 'opus-5-5', name: 'Opus 5.5', desc: 'Para trabajo complejo y tareas cotidianas' },
  { id: 'sonnet-5-5', name: 'Sonnet 5.5', desc: 'El más eficiente para tareas más sencillas' },
  { id: 'haiku-5-5', name: 'Haiku 5.5', desc: 'El más rápido para respuestas inmediatas' },
]
export const EFFORTS = ['Bajo', 'Medio', 'Alto', 'Extra', 'Máx']
export const PERMS = [
  { id: 'Manual', d: 'Pregunta antes de cada acción' }, { id: 'Aceptar ediciones', d: 'Edita archivos sin preguntar' },
  { id: 'Plan', d: 'Propone un plan antes de actuar' }, { id: 'Automático', d: 'Aprueba acciones seguras automáticamente' },
]
export const ENVIRONMENTS = ['web-app', 'api-server', 'dotfiles', 'notas']
export const FOLDERS = ['C:\\Users\\chris\\Documents', 'C:\\Users\\chris\\Desktop\\Facturas', 'C:\\Users\\chris\\source\\repos']
export const BRANCHES = ['main', 'develop', 'feat/checkout', 'fix/login-redirect']
export const PLUGINS = [
  { id: 'gh', name: 'GitHub', desc: 'Repositorios, incidencias y pull requests', cat: 'Desarrollo', on: true },
  { id: 'drive', name: 'Google Drive', desc: 'Busca y lee documentos', cat: 'Productividad', on: true },
  { id: 'gmail', name: 'Gmail', desc: 'Lee y redacta correos', cat: 'Productividad', on: false },
  { id: 'cal', name: 'Google Calendar', desc: 'Eventos y disponibilidad', cat: 'Productividad', on: false },
  { id: 'slack', name: 'Slack', desc: 'Lee canales y envía mensajes', cat: 'Comunicación', on: false },
  { id: 'notion', name: 'Notion', desc: 'Páginas y bases de datos', cat: 'Productividad', on: false },
  { id: 'linear', name: 'Linear', desc: 'Incidencias y proyectos', cat: 'Desarrollo', on: false },
  { id: 'pg', name: 'PostgreSQL (solo lectura)', desc: 'Consultas de auditoría a una base de datos', cat: 'Datos', on: true },
  { id: 'fs', name: 'Filesystem', desc: 'Acceso local a carpetas elegidas', cat: 'Desarrollo', on: true },
]
export const SLASH = [['/help', 'Mostrar ayuda'], ['/clear', 'Limpiar contexto'], ['/model', 'Cambiar de modelo'], ['/compact', 'Compactar el contexto'], ['/review', 'Revisar cambios'], ['/init', 'Crear CLAUDE.md']]
export const ARTIFACTS = [
  { id: 'a1', title: 'Prototipo de panel — v2.4', date: 'ayer', html: '<h2 style="font-family:system-ui">Panel de ventas</h2><p>Ingresos +12 %</p>' },
  { id: 'a2', title: 'Guía de bienvenida', date: '10 dic', html: '<h2 style="font-family:system-ui">Te damos la bienvenida</h2><p>Configuremos lo básico en un minuto.</p>' },
  { id: 'a3', title: 'Contador interactivo', date: '10 dic', html: '<div style="font-family:system-ui;text-align:center;padding:30px"><h2>Contador</h2><button onclick="var o=document.getElementById(\'n\');o.textContent=+o.textContent+1" style="font-size:18px;padding:6px 18px">+1</button><p id="n" style="font-size:40px">0</p></div>' },
]
const now = Date.now(), h = 3600e3, d = 24 * h
const U = (t: string) => ({ id: Math.random().toString(36).slice(2), role: 'user' as const, blocks: [{ t: 'text' as const, text: t }] })
const A = (t: string, extra: any[] = []) => ({ id: Math.random().toString(36).slice(2), role: 'assistant' as const, blocks: [...extra, { t: 'text' as const, text: t }] })
export const SEED_CONVS: Conv[] = [
  { id: 'c1', kind: 'chat', title: 'Descargar video de YouTube', updated: now - 0.3 * h, model: 'opus-5-5', msgs: [U('¿Cómo descargo un video de YouTube con yt-dlp?'), A('Instala **yt-dlp** y ejecuta:\n\n```bash\nyt-dlp -f "bv*+ba/b" "https://youtube.com/watch?v=ID"\n```\n\nPuedes añadir `-x --audio-format mp3` para extraer solo el audio.')] },
  { id: 'c2', kind: 'chat', title: 'Verificar conexión PostgreSQL MCP', updated: now - 2 * h, model: 'opus-5-5', msgs: [U('Verifica la conexión con la extensión de PostgreSQL'),
    A('Ahora sí aparecen las herramientas de la extensión en esta sesión, así que ejecuto la consulta directamente.', [{ t: 'thinking', text: 'Revisando la disponibilidad de una herramienta mencionada previamente.', done: true }, { t: 'tool', name: 'Usó PostgreSQL (solo lectura)', arg: '', out: 'postgres_mcp_connect → ok\npostgres_mcp_query → 1 fila', status: 'done' }]),
    A('**Resultado de** `SELECT current_user, current_database();`:\n\n- `current_user`: **audit_ro**\n- `current_database`: **app_db_dev**\n\n**Herramientas llamadas:**\n\n1. `postgres_mcp_list_connection_profiles`: devolvió un único perfil.\n2. `postgres_mcp_connect`: conectó con ese perfil.\n3. `postgres_mcp_query`: ejecutó la consulta sin errores.')] },
  { id: 'c3', kind: 'chat', title: 'Extensión de auditoría PostgreSQL', updated: now - 6 * h, model: 'sonnet-5-5', msgs: [U('Resume qué hace la extensión'), A('Permite consultar una base de datos en modo solo lectura para auditorías.')] },
  { id: 'c4', kind: 'chat', title: 'Revisión del provider para una API', updated: now - 1 * d, projectId: 'p1', model: 'opus-5-5', msgs: [U('Revisa el provider de la API'), A('Encontré tres puntos a mejorar: reintentos, tiempos de espera y manejo de errores 429.')] },
  { id: 's1', kind: 'code', title: 'Arreglar redirección tras login', updated: now - 0.2 * h, env: 'web-app', where: 'Local', branch: 'fix/login-redirect', model: 'sonnet-5-5', effort: 'Medio', perm: 'Automático', msgs: [
    U('Después de hacer login siempre redirige a / en vez de a la ruta original. Arréglalo.'),
    { id: 'm-s1', role: 'assistant', blocks: [
      { t: 'thinking', text: 'Debo localizar el handler de login y ver cómo se guarda la ruta de retorno.', done: true },
      { t: 'tool', name: 'Grep', arg: 'returnTo|redirect', out: 'src/auth/login.ts:42\nsrc/auth/guard.tsx:18', status: 'done' },
      { t: 'tool', name: 'Read', arg: 'src/auth/login.ts', out: '88 líneas', status: 'done' },
      { t: 'todos', items: [{ text: 'Localizar handler de login', done: true }, { text: 'Persistir returnTo', done: true }, { text: 'Añadir test de regresión', done: false }] },
      { t: 'diff', file: 'src/auth/login.ts', add: 9, del: 2 }, { t: 'diff', file: 'src/auth/guard.tsx', add: 4, del: 1 },
      { t: 'text', text: 'El problema era que `guard.tsx` descartaba `location.state.from`. Ahora se guarda la ruta original y se usa tras autenticar.' }] }] },
  { id: 's2', kind: 'code', status: 'failed', title: 'Migrar endpoints a v2', updated: now - 3 * h, env: 'api-server', where: 'Nube', branch: 'feat/webhooks', model: 'sonnet-5-5', perm: 'Manual', warn: true, msgs: [U('Migra los endpoints /users a v2'), A('Empiezo revisando las rutas existentes.')] },
  { id: 's3', kind: 'code', status: 'merged', title: 'Configurar CI con GitHub Actions', updated: now - 1 * d, env: 'web-app', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [U('Crea un workflow de CI'), A('Creé `.github/workflows/ci.yml` con lint, test y build.')] },
  { id: 's5', kind: 'code', title: 'Refactorizar la capa de acceso a datos', updated: now - 2 * d, env: 'web-app', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [] },
  { id: 's6', kind: 'code', title: 'Añadir pruebas E2E del checkout', updated: now - 4 * d, env: 'web-app', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [] },
  { id: 's7', kind: 'code', title: 'Optimizar el bundle de la web', updated: now - 9 * d, env: 'web-app', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [] },
  { id: 's8', kind: 'code', title: 'Corregir accesibilidad del formulario', updated: now - 14 * d, env: 'web-app', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [] },
  { id: 's9', kind: 'code', title: 'Documentar la API pública', updated: now - 3 * d, env: 'api-server', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [] },
  { id: 's10', kind: 'code', title: 'Limitar peticiones por usuario', updated: now - 7 * d, env: 'api-server', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [] },
  { id: 's11', kind: 'code', title: 'Actualizar dependencias', updated: now - 20 * d, env: 'dotfiles', where: 'Local', branch: 'main', model: 'sonnet-5-5', msgs: [] },
  { id: 's4', kind: 'code', title: 'Ordenar dotfiles', updated: now - 6 * d, env: 'dotfiles', where: 'Local', branch: 'main', msgs: [] },
  { id: 'd1', kind: 'duet', title: 'Organizar facturas de 2026', updated: now - 2 * h, folder: 'C:\\Users\\chris\\Desktop\\Facturas', model: 'opus-5-5', msgs: [U('Ordena las facturas por mes y renómbralas AAAA-MM-proveedor'),
    { id: 'm-d1', role: 'assistant', blocks: [{ t: 'todos', items: [{ text: 'Listar archivos', done: true }, { text: 'Extraer fecha y proveedor', done: true }, { text: 'Renombrar 42 archivos', done: true }] }, { t: 'text', text: 'Listo: 42 facturas renombradas y movidas a 12 carpetas mensuales.' }] }] },
]

const WELCOME = 'Hola, Chris. Te doy la bienvenida a este proyecto. Yo coordino el trabajo aquí: pide lo que necesites y te responderé directamente o iniciaré hilos para trabajar en varias cosas en paralelo.\n\nLos hilos hacen el trabajo por su cuenta y puedes ver su estado en Hilos. Voy a estar pendiente de lo que se está ejecutando y publicaré actualizaciones cuando algo termine o te necesite. También puedes pedirme que cambie mis instrucciones, que conecte tus herramientas o que te envíe actualizaciones programadas.'
export function mkProject(p: Partial<Project> & { id: string; name: string }): Project {
  return { desc: '', instructions: '', goal: '', icon: 'projects', color: 'green', updated: Date.now(), models: { coord: 'sonnet-5-5', threads: 'opus-5-5', effort: 'Medio' }, autoContinue: false,
    notif: { done: true, attention: true }, autoMemory: true, env: { cloud: 'Default', repos: [], local: true, folders: ['C:\\Users\\chris\\source\\repos\\' + p.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')], defaultFolder: 0 },
    chat: [{ id: 'w1', role: 'assistant', text: WELCOME, date: Date.now() }, { id: 'w2', role: 'assistant', text: 'Algunas cosas que podría atender ahora:', suggest: { items: ['Definir la arquitectura y el plan por etapas', 'Diseñar la identidad visual cálida y minimalista'] }, after: 'Un dato ayudaría, aunque ya empieces: ¿qué motores quieres soportar primero, por ejemplo locales o en la nube?' }],
    threads: [], artifacts: [], files: [], ...p }
}
export const SEED_PROJECTS: Project[] = [
  mkProject({ id: 'p1', name: 'Mi aplicación web', desc: 'Frontend, API y despliegue', instructions: '', goal: 'Diseñar y desarrollar una aplicación de escritorio para trabajar con agentes de inteligencia artificial locales y en la nube.\n\nEl producto integrará conversaciones, programación, proyectos persistentes, artefactos, tareas programadas y conectores.\n\nUtilizaremos Electron, React, Vite, TypeScript y SQLite.', pinned: true, updated: now - 1 * d,
    chat: [{ id: 'a1', role: 'assistant', text: WELCOME, date: now - 6 * d }, { id: 'a2', role: 'assistant', text: 'Algunas cosas que podría atender ahora:', suggest: { items: ['Definir la arquitectura y el plan por etapas', 'Diseñar la identidad visual cálida y minimalista'], started: true }, after: 'Un dato ayudaría, aunque ya empieces: ¿qué motores quieres soportar primero, por ejemplo locales o en la nube?' },
      { id: 'a3', role: 'user', text: 'Prototipo interactivo UI/UX V1\nQuiero que trabajes como diseñador senior de producto y desarrollador frontend, para crear el primer prototipo visual interactivo.\n1. Contexto del producto\nSerá una aplicación de escritorio que permitirá trabajar con agentes de inteligencia artificial locales y en la nube desde un único entorno.\nBuscamos combinar:\n• La simplicidad visual de un asistente de escritorio.\n• Las capacidades de automatización de un asistente de oficina.\n• La libertad de elegir diferentes proveedores y modelos.' , ref: 'Especificar búsqueda, proveedores y conversación R1' }],
    threads: [{ id: 't1', title: 'Especificar búsqueda, proveedores y conversación R1', sub: 'R1: Recientes, seguridad y modelo corregidos; 0 errores', status: 'idle', at: now - 4 * d, thumbs: 6, age: '4dd.' }, { id: 't2', title: 'Arquitectura definitiva y planificación', sub: 'Plan por etapas aprobado', status: 'resolved', at: now - 5 * d, thumbs: 2, age: '5dd.' }],
    artifacts: [{ id: 'x1', title: 'Prototipo de interfaz v2.4', age: '4dd.' }, { id: 'x2', title: 'Prototipo de interfaz v2.3', age: '5dd.', isNew: true }, { id: 'x3', title: 'Sistema de iconos 1.0.0', age: '5dd.' }, { id: 'x4', title: 'Prototipo de interfaz v2', age: '6dd.' }, { id: 'x5', title: 'Prototipo de interfaz v1', age: '6dd.' }],
    files: [{ id: 'f1', name: 'icono-app', sub: 'Carpeta', kind: 'folder', age: 'hace 5 días' }, { id: 'f2', name: 'diseno-v2.4', sub: 'Carpeta', kind: 'folder', age: 'hace 5 días' }, { id: 'f3', name: 'identidad-grafica', sub: 'Carpeta', kind: 'folder', age: 'hace 5 días' }, { id: 'f4', name: 'arquitectura', sub: 'Carpeta', kind: 'folder', age: 'hace 6 días' }, { id: 'f5', name: 'Prototipo de interfaz v2.4', sub: 'Artefacto · Chris', kind: 'artifact', age: 'hace 4 días' }, { id: 'f6', name: 'Sistema de iconos 1.0.0', sub: 'Artefacto · Chris', kind: 'artifact', age: 'hace 5 días' }] }),
  mkProject({ id: 'p2', name: 'Cocina', desc: 'Recetas y menús semanales', color: 'orange', icon: 'heart', updated: now - 5 * d }),
]
