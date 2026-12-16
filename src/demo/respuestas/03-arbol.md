Esta es la estructura propuesta para el componente:

```
cas/
├── src/
│   ├── components/
│   │   ├── markdown/
│   │   │   ├── Markdown.tsx      # componente reutilizable
│   │   │   ├── CodeBlock.tsx     # bloques de código y árboles
│   │   │   ├── prepare.ts        # fórmulas y streaming
│   │   │   └── markdown.css
│   │   └── ui.tsx
│   └── views/
│       └── Views.tsx
├── renderer-demo.html
└── package.json
```

También se reconoce con el lenguaje `tree`:

```tree
proyectos/
├── facturas-2026/
│   ├── 2026-01-proveedor.pdf
│   └── 2026-02-proveedor.pdf
└── notas.md
```
