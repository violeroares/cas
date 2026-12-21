import assert from 'node:assert/strict'
import { cleanGeneratedTitle, titlePrompt } from '../electron/title-text'
import { provisionalChatTitle } from '../src/chat-contract'

const message = 'Necesito que revises cómo está implementada la autenticación con Google en el backend y me digas si falta algo'
const clean = (raw: string, source = message) => cleanGeneratedTitle(raw, source)

assert(titlePrompt.startsWith('Generate a short conversation title'))
assert.equal(clean('Revisar autenticación con Google'), 'Revisar autenticación con Google')
assert.equal(clean('Comparar PostgreSQL y SQLite'), 'Comparar PostgreSQL y SQLite')
// Introductions, quotes, Markdown, emoji and the final period are removed.
assert.equal(clean('Título: "Implementar notificaciones."'), 'Implementar notificaciones')
assert.equal(clean('## **Corregir estilos del sidebar** 🎨'), 'Corregir estilos del sidebar')
assert.equal(clean('«Crear archivo de prueba».\nEs un título corto.'), 'Crear archivo de prueba')
// Only whole words are ever dropped, and never in the middle of a technical name.
assert.equal(clean('Revisar la configuración de autenticación con Google OAuth en producción'), 'Revisar la configuración de autenticación con')
assert.equal(clean('Supercalifragilisticoespialidosamente_largo_sin_espacios_nunca_termina'), undefined)
assert(!/\s$/.test(clean('Migrar la base de datos a PostgreSQL ahora mismo por favor') ?? ''))
assert((clean('uno dos tres cuatro cinco seis siete ocho') ?? '').split(' ').length <= 6)
// A message cut short is not a title; a short message may be its own.
assert.equal(clean('Necesito que revises cómo está implementada la autenticación'), undefined)
assert.equal(clean('Crear archivo de prueba', 'Crear archivo de prueba'), 'Crear archivo de prueba')
assert.equal(clean('   '), undefined)
assert.equal(clean('"" ...'), undefined)
// The provisional title: one line, no Markdown or list marks, whole words, about 45 characters; short messages stay as they are.
assert.equal(provisionalChatTitle('Una pregunta en castellano'), 'Una pregunta en castellano')
assert.equal(provisionalChatTitle('Necesito que revises cómo está implementada la autenticación con Google en el backend'), 'Necesito que revises cómo está implementada')
assert.equal(provisionalChatTitle('## **Corregir** los \`estilos\` del [sidebar](https://x.y)\nsegunda línea'), 'Corregir los estilos del sidebar')
assert.equal(provisionalChatTitle('1. Crear un archivo de prueba\n2. Leerlo'), 'Crear un archivo de prueba')
assert.equal(provisionalChatTitle('```ts\nconst a = 1\n```'), 'const a = 1')
assert.equal(provisionalChatTitle('https://ejemplo.com/una/ruta/muy/larga/que/no/tiene/espacios/ni/cortes'), 'https://ejemplo.com/una/ruta/muy/larga/que/no/tiene/espacios/ni/cortes')
assert.equal(provisionalChatTitle('   \n  '), 'Chat con adjuntos')
assert(provisionalChatTitle('Hola, ¿podés explicarme detalladamente cómo funciona el sistema de permisos?').length <= 45)
console.log('Títulos generados: limpieza, límites y copia literal OK')
