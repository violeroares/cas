# Plan de lanzamiento de CAS

Este documento resume cómo vamos a **validar la presentación de las respuestas** antes de llevarla a la aplicación real. El objetivo es que el texto se lea *cómodo*, con una jerarquía clara y sin ruido visual. La primera propuesta ~~usaba un parser propio~~ ahora se apoya en librerías consolidadas.

## Objetivos

Queremos que cada respuesta tenga tres cualidades: que se pueda **escanear rápido**, que el código sea *fácil de copiar* y que las fórmulas se lean ***sin esfuerzo***.

### Etapas

1. Aprobar la presentación visual en el prototipo.
2. Trasladar el componente a Chat, Code, Duet y Proyectos.
   1. Primero Chat, que tiene el flujo más simple.
   2. Después Code, con bloques extensos y diffs.
      - Revisar el ancho de los bloques en pantallas chicas.
      - Comprobar el botón **Copiar** con el teclado.
   3. Por último Duet y Proyectos.
3. Conectar el streaming real cuando llegue la etapa E2.

### Pendientes

- [x] Definir los estilos de títulos y párrafos
- [x] Elegir el resaltador de sintaxis
- [ ] Validar el modo oscuro con el equipo
  - [x] Tablas y citas
  - [ ] Fórmulas largas
- [ ] Probar con respuestas de más de 5.000 palabras

#### Notas

Las referencias de diseño están en la [documentación de Claude](https://docs.claude.com) y en el [sitio de Pi](https://pi.dev/docs/latest/sdk). Para ejecutar la demo usá `npm run demo:respuestas` y abrí la página que indica la consola.

##### Detalle menor

Un subtítulo de quinto nivel se ve más chico y en gris.
