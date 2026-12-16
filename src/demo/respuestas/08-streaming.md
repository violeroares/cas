## Respuesta en streaming

Esta respuesta llega **de a pedazos chicos** para probar el *renderizado progresivo*. Las marcas abiertas, como `código en línea`, ~~tachado~~ o un [enlace](https://pi.dev), se completan mientras llegan.

1. Primer paso con **negrita**
2. Segundo paso con una lista anidada:
   - Elemento A
   - Elemento B

| Paso | Estado |
| --- | --- |
| Parseo | Listo |
| Resaltado | Listo |

```ts
export async function* stream(texto: string) {
  for (const parte of texto.match(/.{1,6}/gs) ?? []) {
    await new Promise(r => setTimeout(r, 20))
    yield parte
  }
}
```

$$
f(x) = \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}(x-a)^n
$$

- [x] El bloque de código se muestra aunque falte cerrar las comillas invertidas
- [ ] La fórmula aparece completa al cerrarse

> Fin de la respuesta.
