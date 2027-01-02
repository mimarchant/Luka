# Luka

PWA personal para explorar los gastos del mes en pesos chilenos. Hay dos versiones separadas. La demo predeterminada funciona sin conexión con datos ficticios de octubre a diciembre de 2026. El [modo privado](PRIVATE.md) usa Google o Cloudflare Access y una base D1 para registrar, editar y borrar movimientos de una persona. Permite comparar la cartola CSV en pesos, importar filas elegidas y exportar el mes. La bandeja procesa avisos de compras, avances y transferencias a terceros mediante Resend. Por defecto, cada aviso requiere confirmación. Puedes activar el registro automático de compras verificadas.

## Desarrollo de la demo

Con Node.js 24, ejecuta `npm ci` y luego `npm run dev`. Para verificar la versión de producción, usa los siguientes comandos.

```sh
npm test
npm run build
npm run preview
```

El build comprueba TypeScript y genera `dist/`, incluido el service worker. Para instalar en el teléfono, sirve esa carpeta desde la raíz de un dominio HTTPS. En Safari del iPhone, elige Compartir → Agregar a Inicio. Abre la app con conexión antes de probar el modo sin conexión. El servidor de desarrollo no registra el service worker.

## Cómo probar la demo

1. Cambia de mes y revisa el total gastado, la cantidad de gastos y la categoría principal. Puedes comparar el monto y porcentaje de cada categoría sin ingresar tu sueldo.
2. Pulsa una categoría para ver sus movimientos. Prueba la búsqueda con «cafe» y cambia el filtro.
3. Abre un gasto y elige otra categoría. El resumen se actualiza sin cambiar el total gastado. Los ingresos quedan fuera del gráfico.
4. Oculta los montos y activa el tema oscuro. Recarga sin conexión tras la primera carga completa de producción.

El tema, la visibilidad de los montos y las categorías corregidas se guardan en localStorage del navegador. Borrar los datos del sitio restablece la demo. Ocultar montos es una ayuda visual. Usa solo ejemplos ficticios en este repositorio público.

## Estructura

- `src/ledger.ts` contiene los cálculos y filtros. Los gastos usan montos positivos en pantalla y enteros negativos en CLP en el registro interno y en la exportación.
- `src/demo.ts` define los escenarios y `src/store.ts` administra la vista y preferencias con Pinia.
- `scripts/offline.mjs` genera una lista de archivos estáticos y una versión de caché basada en su contenido. Las rutas de API no se guardan en esa caché.
- GitHub Actions ejecuta pruebas y build al abrir un PR hacia main y al integrar cambios.
