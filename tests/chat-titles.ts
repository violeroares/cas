import assert from 'node:assert/strict'
import { cleanGeneratedTitle, titlePrompt } from '../electron/title-text'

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
console.log('Títulos generados: limpieza, límites y copia literal OK')
