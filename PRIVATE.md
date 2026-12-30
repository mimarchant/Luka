# Modo privado de Luka

Un Worker sirve la interfaz y la API en el mismo origen. Usa una base D1 y una identidad de Cloudflare Access por instalación. Cambiar el propietario sin cambiar la base daría acceso al historial anterior.

## Validación local

Con Node 24, ejecuta `npm ci`, `npm test`, `npm run db:local` y `npm run check:worker`. Las pruebas crean una D1 efímera con Miniflare y usan identidades y firmas de prueba. El último comando genera `dist-private/` y comprueba el empaquetado del Worker sin desplegarlo. No hacen falta credenciales reales. Con `npx wrangler dev --local` y sin identidad firmada se espera un 401.

La demo usa `npm run dev` o `npm run build` y tiene su propio service worker. Usa un origen nuevo para la versión privada y evita publicar `dist-private/` como sitio estático. Esta versión necesita conexión y no registra un service worker. El navegador guarda preferencias de tema y visibilidad. Los movimientos privados se mantienen en memoria durante la sesión de la página y se guardan en D1.

## Instalación en Cloudflare

1. Selecciona una cuenta con Wrangler. Crea una base exclusiva con `npx wrangler d1 create luka`. Copia `wrangler.jsonc` a `wrangler.private.jsonc` (ignorado por Git), reemplaza el identificador de ceros por el ID de D1 y configura un dominio propio mediante `routes` con `custom_domain: true`. Conserva `run_worker_first` y los accesos alternativos deshabilitados.
2. Protege todo el dominio en Cloudflare Access con una aplicación self-hosted y una política Allow limitada al correo del propietario. En la configuración privada añade `vars` con `ACCESS_TEAM` (solo el subdominio del equipo), `ACCESS_AUD` (Audience de esa aplicación) y `OWNER_EMAIL`. Nunca uses variables VITE para estos valores. El Worker exige firma RS256, emisor, audiencia, expiración, sujeto y correo autorizado.
3. Revisa la cuenta y el destino antes de ejecutar `npx wrangler d1 migrations apply DB --remote --config wrangler.private.jsonc`. Compila con `npm run build:private` y publica con `npx wrangler deploy --config wrangler.private.jsonc`. Los comandos remotos modifican tu cuenta. No forman parte del CI.
4. Comprueba en una ventana privada que se solicita la autenticación. Una segunda identidad debe quedar fuera. Con el propietario, agrega un ingreso y un gasto ficticios, cambia la categoría y verifica el resultado después de recargar. Para salir, abre `/cdn-cgi/access/logout` y cierra la pestaña.

## Recepción de eventos de Resend

El endpoint POST `/hooks/resend` queda inactivo sin configuración. Para probarlo, registra el evento `email.received` en Resend y configura el secreto de firma con `npx wrangler secret put RESEND_WEBHOOK_SECRET --config wrangler.private.jsonc` y el destinatario exacto con `npx wrangler secret put RESEND_INBOX --config wrangler.private.jsonc`. En Access exceptúa exclusivamente la ruta exacta del webhook del inicio de sesión interactivo. El Worker valida la firma Svix sobre el cuerpo original y la marca de tiempo. No excluyas el dominio entero ni la API.

Cada entrega válida para el destinatario configurado guarda en `inbox` únicamente el identificador de correo y la hora de registro. Los reintentos con el mismo identificador reciben 204 sin duplicar la fila. El Worker no pide el contenido a Resend, no accede a Gmail y no genera gastos. Una firma de Resend acredita la entrega, no la procedencia bancaria del correo. Usa mensajes ficticios hasta validar la autenticidad del remitente y el parser. No subas correos, capturas con datos personales, tokens ni archivos de configuración privados al repositorio.

## API del propietario

- GET `/api/movements?month=2026-12` devuelve el mes solicitado.
- POST `/api/movements` recibe fecha ISO local, comercio, importe entero en CLP y categoría. Los ingresos son positivos con categoría Ingreso. Los gastos son negativos. El método se asigna en el servidor.
- PATCH `/api/movements/:id` cambia la categoría de un gasto.

Las escrituras requieren JSON y un encabezado Origin igual al origen del Worker. El siguiente cuerpo es un ejemplo ficticio para POST.

```json
{"date":"2026-12-04","merchant":"Feria","amount":-5300,"category":"Alimentación"}
```
