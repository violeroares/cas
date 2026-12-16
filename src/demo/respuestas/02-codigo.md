Acá tenés el componente mínimo y un par de ejemplos en otros lenguajes.

```tsx
import { Markdown } from './components/markdown/Markdown'

export function Respuesta({ texto, enCurso }: { texto: string; enCurso: boolean }) {
  // El renderizador completa la sintaxis abierta mientras llega el streaming.
  return <Markdown text={texto} streaming={enCurso} />
}
```

```python
from dataclasses import dataclass

@dataclass
class Factura:
    proveedor: str
    total: float

def resumen(facturas: list[Factura]) -> dict[str, float]:
    """Suma los totales por proveedor."""
    out: dict[str, float] = {}
    for f in facturas:
        out[f.proveedor] = out.get(f.proveedor, 0) + f.total
    return out
```

```bash
npm ci
npm run demo:respuestas   # abre la conversación de demostración
```

```powershell
Get-ChildItem -Path $env:APPDATA\"Chris Agent Studio CAS" -Recurse |
  Where-Object { $_.Length -gt 1MB } |
  Sort-Object Length -Descending
```

```json
{
  "modelo": "opus",
  "esfuerzo": "medio",
  "herramientas": ["leer", "buscar"],
  "streaming": true
}
```

```sql
SELECT proveedor, SUM(total) AS total
FROM facturas
WHERE fecha >= DATE '2026-01-01'
GROUP BY proveedor
ORDER BY total DESC;
```

```diff
- const reintentos = 1
+ const reintentos = 3
  const timeout = 30_000
```

Un bloque sin lenguaje se muestra como texto plano, y una línea larga se desplaza en horizontal sin romper el diseño:

```
INFO  2026-12-16T17:46:55Z  catalog  modelos descubiertos: 42  proveedores: 6  tiempo: 812 ms  origen: pi-cas-v1/catalog-cache.json
```
