import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../src/components/markdown/Markdown'
import { normalizeMath } from '../src/components/markdown/prepare'
import { collapses, UserBody } from '../src/components/UserText'

// Pruebas del renderizador de respuestas. Corren en Node, sin red ni inferencia.
const html = (text: string, streaming = false) => renderToStaticMarkup(<Markdown text={text} streaming={streaming} />)

// HTML y enlaces peligrosos nunca llegan al DOM como elementos activos.
const unsafe = html('<script>alert(1)</script>\n\nUn <b>texto</b> e <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) [y](data:text/html,hola) ![i](https://example.com/a.png)')
assert.doesNotMatch(unsafe, /<script|<b>|<img|\sonerror="|href="javascript|href="data/)
assert.match(unsafe, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
assert.match(unsafe, /class="md-img"/)
assert.match(html('[sitio](https://pi.dev)'), /href="https:\/\/pi\.dev\/" target="_blank" rel="noopener noreferrer"/)
assert.doesNotMatch(html('[ruta](/local) [red](//example.com) [archivo](file:///C:/file) [clave](https://user:pass@example.com)'), /href=/)

// Elementos de Markdown y GFM.
const full = html('# T\n\n~~x~~ **b** *i*\n\n- [x] hecho\n- [ ] pendiente\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n> cita\n\n---\n\n```ts\nconst a = 1\n```')
for (const re of [/<h1>T<\/h1>/, /<del>x<\/del>/, /<strong>b<\/strong>/, /<em>i<\/em>/, /md-check on/, /class="md-table"/, /<blockquote>/, /<hr\/>/, /class="md-lang">typescript</, /hljs-keyword/]) assert.match(full, re)

// Árboles de directorios.
assert.match(html('```\nsrc/\n├── a.ts\n└── b.ts\n```'), /md-tree/)
assert.doesNotMatch(html('```\nnpm ci\nnpm test\n```'), /md-tree/)
assert.match(full, /<li class="task-list-item done">/)
assert.match(full, /aria-label="Copiar tabla"/)
assert.match(html('```__proto__\nraw code\n```'), /class="md-lang">__proto__/)

// Fórmulas: $$…$$, \(…\) y \[…\]; un precio con $ no es fórmula.
assert.match(html('Energía $$E=mc^2$$ y \\(x^2\\)'), /class="katex"/)
assert.match(html('\\[\n\\sum_k k\n\\]'), /katex-display/)
assert.doesNotMatch(html('Cuesta $25 o $30'), /katex/)
assert.doesNotMatch(html('$$\\href{https://example.com}{x} + \\includegraphics{https://example.com/a.png}$$'), /href=|<img/)
assert.equal(normalizeMath('```\n\\(x\\)\n```'), '```\n\\(x\\)\n```')

// Streaming: cualquier prefijo de una respuesta se renderiza sin errores y sin marcas sueltas al final.
const sample = '# Resultado\n\n**Texto** con `código` y [enlace](https://pi.dev).\n\n' +
  '| Columna | Valor |\n| --- | --- |\n| Uno | Dos |\n\n```ts\nconst x = 1\n```\n\n$$E=mc^2$$'
for (let i = 1; i <= sample.length; i++) html(sample.slice(0, i), true)
assert.match(html('Texto en **negr', true), /<strong>negr<\/strong>/)
assert.match(html('Un `códi', true), /<code>códi<\/code>/)
assert.match(html('```python\ndef f(', true), /class="md-lang">python</)
assert.match(html('Ver [enlace](https://pi.d', true), /md-link-pending/)

console.log('Renderizador de respuestas: pruebas correctas')

// Mensajes del usuario: el subconjunto observado en Claude Desktop. Todo lo demás queda como se escribió.
const user = (text: string) => renderToStaticMarkup(<UserBody text={text} />).replace(/^<div class="um-body">|<\/div>$/g, '').replace(/ data-edge="[^"]*"/g, '')
for (const literal of ['# Título', '## Subtítulo', '### Tres', '~~tachado~~', '| a | b |\n|---|---|\n| 1 | 2 |', '- uno\n- dos', '+ uno', '1) uno',
  '_cursiva_ y __init__', '[x](https://pi.dev) y https://pi.dev', 'Título\n===', '---', '    sangrado', '\\*sin cursiva\\*', 'a &amp; b', '```ts\nsin cerrar **x**'])
  assert.equal(user(literal), renderToStaticMarkup(<>{literal}</>), 'Queda literal: ' + JSON.stringify(literal))
assert.equal(user('uno\ndos\n\n\ntres'), 'uno\ndos\n\n\ntres', 'Saltos y líneas en blanco')
assert.equal(user('a **negrita**, *cursiva* y `npm start`.'), 'a <strong>negrita</strong>, <em>cursiva</em> y <code>npm start</code>.')
assert.equal(user('## Con **negrita**'), '## Con <strong>negrita</strong>')
assert.equal(user('- ver **esto**'), '- ver <strong>esto</strong>')
// Un bloque se separa con su margen: las líneas en blanco que lo rodean no se suman.
assert.equal(user('antes\n\n1. uno\n2. dos\n\ndespués'), 'antes<ol><li value="1">uno</li><li value="2">dos</li></ol>después')
assert.equal(user('1. a\n1. b'), '<ol><li value="1">a</li><li value="1">b</li></ol>', 'Los números son los escritos')
assert.equal(user('* uno\n* con *énfasis*\n  y otra línea'), '<ul><li>uno</li><li>con <em>énfasis</em>\ny otra línea</li></ul>')
assert.equal(user('> cita **fuerte**\n> segunda\n\nfin'), '<blockquote>cita <strong>fuerte</strong>\nsegunda</blockquote>fin')
const cards = user('a\n\n```js\nconst a = 5\n```\n\n```diff\n- 1\n+ 2\n```\nfin')
assert.match(cards, /^a<pre class="um-code"><code class="hljs language-js">/)
assert.match(cards, /hljs-keyword">const</)
assert.match(cards, /hljs-deletion">- 1<[\s\S]*hljs-addition">\+ 2</)
assert.match(cards, /<\/pre>fin$/)
assert.doesNotMatch(cards, /```|md-code|<button|md-lang/, 'Sin delimitadores, cabecera ni botón')
assert.match(user('```\n**x** <b>y</b>\n```'), /\*\*x\*\* &lt;b&gt;y&lt;\/b&gt;/)
assert.doesNotMatch(user('<script>alert(1)</script> **<img src=x onerror=alert(1)>** [y](javascript:alert(1))'), /<script|<img|<a /)
// Umbral calibrado con líneas de 21 px: 14 se ven completas y 15 se contraen.
assert.equal(collapses(14 * 21), false)
assert.equal(collapses(15 * 21), true)
console.log('Mensajes del usuario: subconjunto de Markdown, tarjetas y umbral OK')
