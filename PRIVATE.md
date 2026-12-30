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

### Configurar la lectura de compras

1. Aplica las migraciones pendientes, incluida `0002_imports.sql`, antes de actualizar el Worker. Sirve el build privado y comprueba primero el acceso del propietario.
2. En [Resend Inbound](https://resend.com/features/inbound), elige una dirección exclusiva y difícil de adivinar. Configura la dirección y el webhook como se indica arriba. Concede a la clave solo los permisos necesarios para consultar correos entrantes. Carga los valores con Wrangler cuando solicite cada uno. Mantén las claves fuera del cliente y de Git.

```sh
npx wrangler secret put RESEND_API_KEY --config wrangler.private.jsonc
npx wrangler secret put BANK_SENDER --config wrangler.private.jsonc
```

3. Usa en `BANK_SENDER` la dirección completa del remitente, sin el nombre visible. Para probar, configura primero un remitente de prueba controlado por ti. El Worker solo lee el mensaje si tiene las dos variables y el destinatario coincide. Si faltan, queda el ID recibido y no se reprocesa automáticamente. Puedes reenviar el evento desde Resend una vez configurado.
4. En [Gmail](https://support.google.com/mail/answer/10957?hl=es), añade la dirección de reenvío y completa la verificación desde la bandeja de Resend. Deja desactivado el reenvío general. Filtra solo el remitente esperado y el asunto «Cargo en Cuenta». Nunca reenvíes todo el buzón, códigos de acceso ni mensajes de recuperación. Gmail enviará una copia del correo completo al proveedor. Revisa su retención antes de usar datos reales.
5. Comprueba la entrega con un ejemplo inventado. Abre **Avisos**, verifica los datos y elige una categoría. **Recordar para este comercio** guarda una regla para futuros avisos. Cambia el remitente de prueba y el filtro por el remitente bancario verificado antes de usarlo.

Ejemplo sintético para el asunto «Cargo en Cuenta» en el formato admitido.

> Te informamos que se ha realizado una compra por $6.250 con cargo a Cuenta ****0000 en TIENDA EJEMPLO el 18/11/2025 09:05.

### Revisión y automatización

- Por defecto, cada compra reconocida espera confirmación. Un formato desconocido solo permite descartar el aviso y registrar la compra aparte. Un reintento del mismo ID se procesa una vez. Una coincidencia en fecha, comercio y monto con un movimiento existente pide revisión incluso si cambia el identificador.
- Para optar por el registro automático, configura `BANK_IMPORT_MODE` como `auto` en las variables del Worker privado. En ese modo exige un comercio con categoría, asunto admitido, un único destinatario de entrega en `received_for` y el correo del propietario como único destinatario original. Si se incumplen esas condiciones la compra queda para revisión. Elimina la variable para volver a confirmar todo. Las reglas son sugerencias y pueden equivocarse.
- **La firma del webhook acredita a Resend. El remitente, el asunto y los destinatarios por sí solos no autentican al banco.** Conserva el modo de revisión si no puedes garantizar la procedencia del reenvío. Una alerta falsa podría alterar el saldo mostrado en modo automático. Luka no tiene acceso para mover dinero.
- El Worker obtiene el texto o HTML desde la API de Resend y lo procesa en memoria. No guarda el mensaje, el saludo, los dígitos de cuenta ni adjuntos en D1. Se conservan ID, estado y hora de recepción. Los campos extraídos se guardan durante la revisión y se limpian de la bandeja al resolverla. La ficha del gasto conserva fecha y hora local, monto, comercio, categoría y método. «Cuenta» no distingue tarjeta física de Apple Pay.
- Las pruebas usan una D1 temporal y Resend simulado. Antes de activar reenvíos reales verifica que el endpoint está protegido, que el mensaje de prueba se procesa exactamente una vez y que una identidad ajena no puede consultar la bandeja. No subas correos ni capturas con datos personales al repositorio.

## API del propietario

- GET `/api/imports` muestra hasta 50 pendientes. Actualiza la bandeja para ver más tras resolverlos.
- POST `/api/imports/:id` acepta `{"action":"dismiss"}` o `{"action":"confirm","category":"Alimentación","remember":true}`. Una resolución repetida devuelve 409.
- GET `/api/movements?month=2026-12` devuelve el mes solicitado.
- POST `/api/movements` recibe fecha ISO local, comercio, importe entero en CLP y categoría. Los ingresos son positivos con categoría Ingreso. Los gastos son negativos. El método se asigna en el servidor.
- PATCH `/api/movements/:id` cambia la categoría de un gasto.

Las escrituras requieren JSON y un encabezado Origin igual al origen del Worker. El siguiente cuerpo es un ejemplo ficticio para POST.

```json
{"date":"2026-12-04","merchant":"Feria","amount":-5300,"category":"Alimentación"}
```
