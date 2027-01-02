# Modo privado de Luka

Un Worker sirve la interfaz y la API en el mismo origen. Usa una base D1 y una identidad de Google o Cloudflare Access por instalación. Cambiar el propietario sin cambiar la base daría acceso al historial anterior.

## Validación local

Con Node 24, ejecuta `npm ci`, `npm test`, `npm run db:local` y `npm run check:worker`. Las pruebas crean una D1 efímera con Miniflare y usan identidades y firmas de prueba. El último comando genera `dist-private/` y comprueba el empaquetado del Worker sin desplegarlo. No hacen falta credenciales reales. Con `npx wrangler dev --local` y sin identidad firmada se espera un 401.

La demo usa `npm run dev` o `npm run build` y tiene su propio service worker. Usa un origen nuevo para la versión privada y evita publicar `dist-private/` como sitio estático. Esta versión necesita conexión y no registra un service worker. El navegador guarda preferencias de tema y visibilidad. Los movimientos privados se mantienen en memoria durante la sesión de la página y se guardan en D1.

## Inicio de sesión con Google en Workers

Para una instalación personal con Gmail puedes usar el botón de Google y el Worker sin contratar Zero Trust. El inicio de sesión solo confirma la identidad y es independiente del reenvío de alertas.

1. Crea una base D1 exclusiva para Luka si todavía no la tienes. Configura el ID en una copia privada de `wrangler.jsonc` y habilita `workers_dev` para la URL de producción si usas ese dominio. Mantén `preview_urls` en falso y `run_worker_first` en verdadero. Aplica las migraciones de D1 hasta `0004_credit_category.sql` antes de publicar esta versión.
2. En [Google Auth Platform](https://console.cloud.google.com/auth/overview) usa un proyecto personal, una audiencia externa de prueba y un cliente OAuth de tipo **Aplicación web**. Añade la cuenta propietaria como usuario de prueba. En **Orígenes autorizados de JavaScript** registra solo el origen HTTPS exacto de producción, sin ruta ni barra final. El botón usa una ventana emergente. No requiere URI de redirección, secreto de cliente ni permisos de la API de Gmail.
3. En el Worker de producción configura `OWNER_EMAIL` como secreto con la dirección completa de Gmail. Añade `GOOGLE_CLIENT_ID` con el ID público del cliente web. Usa variables de ejecución del Worker. No pongas datos personales en Git, el frontend ni los registros.
4. Compila con `npm run build:private`. Si despliegas desde el equipo usa `npx wrangler deploy --keep-vars --config wrangler.private.jsonc`. Si tienes Workers Builds, confirma que el despliegue desde main mantiene las variables y la base de producción.
5. En una ventana privada comprueba que la raíz muestra el botón de Google, que `/api/imports` sin sesión devuelve 401 y que una cuenta ajena no puede entrar. Entra con la cuenta autorizada y prueba **Cerrar sesión**. Si falla la ventana emergente en el teléfono, comprueba que el navegador permite abrirla en ese origen.

El Worker verifica la firma de Google, el emisor, la audiencia, la vigencia, el desafío de un solo uso y la dirección Gmail verificada. Solo se sirve públicamente la pantalla de inicio, el manifiesto y sus iconos. El webhook conserva su propia validación de firma. La sesión dura 24 horas, se revoca al salir y usa una cookie HttpOnly y Secure. D1 guarda el hash asociado a la sesión, el desafío consumido, el vencimiento y la revocación. Los registros vencidos se limpian al iniciar otra sesión. No se almacena la credencial de Google. Si se define `GOOGLE_CLIENT_ID`, Luka solo usa Google. Si el valor es inválido, el acceso queda cerrado.

## Alternativa con Cloudflare Access

1. Selecciona una cuenta con Wrangler. Crea una base exclusiva con `npx wrangler d1 create luka`. Copia `wrangler.jsonc` a `wrangler.private.jsonc` (ignorado por Git), reemplaza el identificador de ceros por el ID de D1 y configura un dominio propio mediante `routes` con `custom_domain: true`. Conserva `run_worker_first` y los accesos alternativos deshabilitados.
2. Protege todo el dominio en Cloudflare Access con una aplicación self-hosted y una política Allow limitada al correo del propietario. En la configuración privada añade `vars` con `ACCESS_TEAM` (solo el subdominio del equipo), `ACCESS_AUD` (Audience de esa aplicación) y `OWNER_EMAIL`. Nunca uses variables VITE para estos valores. El Worker exige firma RS256, emisor, audiencia, expiración, sujeto y correo autorizado.
3. Revisa la cuenta y el destino antes de ejecutar `npx wrangler d1 migrations apply DB --remote --config wrangler.private.jsonc`. Compila con `npm run build:private` y publica con `npx wrangler deploy --config wrangler.private.jsonc`. Los comandos remotos modifican tu cuenta. No forman parte del CI.
4. Comprueba en una ventana privada que se solicita la autenticación. Una segunda identidad debe quedar fuera. Con el propietario, agrega un ingreso y un gasto ficticios, cambia la categoría y verifica el resultado después de recargar. Para salir, abre `/cdn-cgi/access/logout` y cierra la pestaña.

## Recepción de eventos de Resend

El endpoint POST `/hooks/resend` queda inactivo sin configuración. Para probarlo, registra el evento `email.received` en Resend y configura el secreto de firma con `npx wrangler secret put RESEND_WEBHOOK_SECRET --config wrangler.private.jsonc` y el destinatario exacto con `npx wrangler secret put RESEND_INBOX --config wrangler.private.jsonc`. Si usas Cloudflare Access, exceptúa exclusivamente la ruta exacta del webhook del inicio de sesión interactivo. El Worker valida la firma Svix sobre el cuerpo original y la marca de tiempo. No excluyas el dominio entero ni la API.

### Probar el lector desde el teléfono

En Safari, abre la dirección de Luka y usa Compartir → Agregar a Inicio. Activa Abrir como app web. Entra desde el ícono con la cuenta autorizada y abre **Avisos → Probar el lector con un ejemplo**. Elige compra en cuenta, compra con crédito, avance o transferencia. Esta prueba ejecuta el mismo lector en el dispositivo con datos ficticios. No consulta Gmail, no envía los ejemplos ni guarda movimientos.

La bandeja indica si faltan ajustes para recibir o leer mensajes y cuál fue la última entrega al Worker, incluso si el aviso se descartó. Tener los ajustes cargados no acredita que las credenciales sean válidas o el filtro de Gmail funcione. Una entrega firmada tampoco acredita que el correo proceda del banco. Mantén la revisión manual durante las pruebas.

### Configurar la lectura de compras

1. Aplica las migraciones pendientes, incluida `0004_credit_category.sql`, antes de actualizar el Worker. Sirve el build privado y comprueba primero el acceso del propietario.
2. En [Resend Inbound](https://resend.com/features/inbound), elige una dirección exclusiva y difícil de adivinar. Configura la dirección y el webhook como se indica arriba. Concede a la clave solo los permisos necesarios para consultar correos entrantes. Carga los valores con Wrangler cuando solicite cada uno. Mantén las claves fuera del cliente y de Git.

```sh
npx wrangler secret put RESEND_API_KEY --config wrangler.private.jsonc
npx wrangler secret put BANK_SENDER --config wrangler.private.jsonc
```

3. Usa en `BANK_SENDER` la dirección completa del remitente de compras, sin el nombre visible. Para leer comprobantes a terceros configura también `BANK_TRANSFER_SENDER` como secreto independiente. Si ya procesabas transferencias con el mismo remitente, configura esa dirección también en el nuevo secreto. Si falta, el aviso queda pendiente y admite reintento. Para probar, configura primero un remitente de prueba controlado por ti. El Worker solo lee el mensaje si tiene las dos variables y el destinatario coincide. Si faltan, queda el ID recibido y no se reprocesa automáticamente. Una vez configurado, usa **Avisos → Reintentar lectura**. Si un filtro de Gmail deja de coincidir con el remitente, el mensaje nunca llega a Luka. Verifica periódicamente el filtro contra la cartola.
4. En [Gmail](https://support.google.com/mail/answer/10957?hl=es), añade la dirección de reenvío y completa la verificación desde la bandeja de Resend. Deja desactivado el reenvío general. Crea filtros separados para cada par de remitente y asunto que quieras recibir. Usa la frase entre comillas en Gmail. El filtro puede coincidir con asuntos más largos. Luka exige que el asunto completo y el tipo de operación del cuerpo concuerden. Nunca reenvíes todo el buzón, códigos de acceso ni mensajes de recuperación. Gmail enviará una copia del correo completo al proveedor. Según la [retención de Resend](https://resend.com/docs/knowledge-base/account-quotas-and-limits), el plazo general es de 30 días. En el producto Inboxes los hilos, mensajes y adjuntos se conservan hasta eliminarlos. Los comprobantes de transferencias pueden incluir datos de terceros. Evalúa usar la cartola para estas operaciones antes de ampliar un filtro.
5. Comprueba la entrega con un ejemplo inventado. Abre **Avisos**, verifica los datos y elige una categoría. **Recordar para este comercio** guarda una regla para futuros avisos. Cambia el remitente de prueba y el filtro por el remitente bancario verificado antes de usarlo.

Ejemplo sintético para el asunto «Cargo en Cuenta» en el formato admitido.

> Te informamos que se ha realizado una compra por $6.250 con cargo a Cuenta ****0000 en TIENDA EJEMPLO el 18/11/2025 09:05.

| Remitente configurado | Asunto del aviso |
| --- | --- |
| `BANK_SENDER` | Cargo en Cuenta |
| `BANK_SENDER` | Compra con Tarjeta de Crédito |
| `BANK_TRANSFER_SENDER` | Transferencia a Terceros |

Para transferencias, limita el filtro al remitente de comprobantes, al asunto `"Transferencia a Terceros"` y a la frase `"Comprobante de Transferencia a terceros"` en «Contiene las palabras». En algunos formatos esta última frase es el asunto completo y el lector también lo admite. Evita incluir avisos de otras operaciones del mismo remitente.

El lector también admite compras de débito y avances con el remitente de compras. Verifica su origen antes de añadir filtros para esos asuntos. Cada filtro debe conservar la copia en Gmail. El estado de configuración en Luka indica qué remitentes se cargaron en el Worker. Para comprobar el reenvío se necesita una entrega real.

### Diagnosticar una lectura pendiente

La consulta usa `redirect: 'manual'` y rechaza las redirecciones sin seguirlas. El Worker identifica a Luka en cada consulta con el [encabezado User-Agent que exige Resend](https://resend.com/docs/api-reference/introduction#user-agent). Si el webhook responde 503, abre **Avisos** y actualiza la lista. Un código HTTP junto al aviso corresponde a la consulta de lectura, que es independiente de la entrega del webhook. Con 401 o 403 revisa la clave, sus permisos y el encabezado. Con 429 o 5xx espera antes de reintentar. Si la consulta falla antes de obtener un estado HTTP o el JSON es inválido, se conserva el aviso con `read_failed`.

Tras corregir el problema utiliza **Reintentar lectura** en el mismo aviso. No hace falta enviar otro correo. El reintento manual mantiene la revisión y reemplaza el motivo del fallo cuando recupera el mensaje.

### Revisión y automatización

- Por defecto, cada compra espera confirmación. Para registrar automáticamente las compras nuevas que superen las comprobaciones, configura `BANK_IMPORT_MODE=verified` en el Worker privado. Los comercios desconocidos aparecen en **Sin categoría**. Al editar la compra puedes guardar una regla para las siguientes compras en ese comercio. El modo anterior `auto` exige además una categoría conocida. Elimina la variable para volver a confirmar todo. El cambio de modo no vuelve a procesar avisos resueltos ni pendientes de revisión.
- Ambos modos automáticos requieren el remitente configurado, el asunto y formato de compra admitidos y `authentication.dmarc=pass` en la respuesta de la API de Resend. Se admiten dos rutas de entrega. Si el único destinatario en `to` es el propietario, `received_for` debe contener solo el buzón de Luka. Si es el buzón de Luka, `received_for` debe contener exactamente ese buzón y la dirección del propietario, en cualquier orden.
- El mismo ID se procesa una sola vez. Una coincidencia de fecha, monto y comercio pasa a revisión. Lo mismo ocurre si ya existe un movimiento sin hora con esa fecha y monto. Los avisos con formato desconocido se pueden descartar y registrar a mano. El Worker procesa el correo aunque Luka esté cerrada. En modo automático el resumen se actualiza al volver a la app y cada minuto mientras esté visible y sin diálogos abiertos.
- **La firma del webhook acredita a Resend.** Las comprobaciones del correo reducen el riesgo de registros falsos, pero no comprueban la operación contra la cartola. Si tienes dudas sobre el origen del reenvío, conserva la revisión manual. Luka no tiene acceso para mover dinero.
- El Worker obtiene el texto o HTML desde la API de Resend y lo procesa en memoria. No guarda el mensaje, el saludo, los dígitos de cuenta ni adjuntos en D1. Se conservan ID, estado y hora de recepción. Los campos extraídos se guardan durante la revisión y se limpian de la bandeja al resolverla. La ficha del gasto conserva fecha y hora local, monto, comercio, categoría y método. «Cuenta» no distingue tarjeta física de Apple Pay.
- Las pruebas usan una D1 temporal y Resend simulado. Antes de activar reenvíos reales verifica que el endpoint está protegido, que el mensaje de prueba se procesa exactamente una vez y que una identidad ajena no puede consultar la bandeja. No subas correos ni capturas con datos personales al repositorio.

## Movimientos y conciliación

- **Gastos del mes** muestra el total gastado en positivo. Los ingresos y traspasos quedan fuera del total. Si las devoluciones superan los gastos, el total muestra cero y el excedente aparece por separado. Las devoluciones se descuentan de la categoría en el mes del abono. Cuando una categoría queda negativa, el gráfico reparte los porcentajes entre las categorías con gasto neto positivo.
- Para corregir monto, fecha, descripción, tipo o categoría, abre el movimiento. En los manuales puedes escoger cuenta, efectivo o crédito. Cambiar la fecha a otro mes abre ese periodo. Eliminar requiere confirmación y mantiene el identificador de aviso resuelto para que un reintento de Resend no lo registre otra vez.
- Si ya registraste las compras a crédito, clasifica el pago de la tarjeta como **Traspaso saliente** de tu cuenta. Un avance a crédito se sugiere como traspaso y queda en revisión. Registra las compras de ese efectivo al realizarlas. Las comisiones son gastos separados.
- Las transferencias a terceros esperan una fecha y una categoría. El comprobante admitido carece de fecha. Se usa una descripción genérica para evitar guardar nombre, RUT, cuentas o mensaje del destinatario. Tanto estas transferencias como los avances y los reintentos manuales requieren revisión incluso con automatización opcional.
- Si la lectura falla, el aviso queda disponible para reintentar o descartar. Un remitente inesperado nunca genera un movimiento. La bandeja marca posibles duplicados por fecha y monto. Al recibir un 503, busca el evento `luka_unavailable` en los logs del Worker. Los códigos omiten el cuerpo de la solicitud, identificadores y mensajes de excepción. La persistencia de logs depende de la configuración de Cloudflare.

En **Movimientos → Conciliar cartola** elige el mes de una sola cuenta y un CSV UTF-8 de hasta 1 MB y 1.000 filas. Sirven coma, punto y coma y tabulación. Las fechas deben ser DD/MM/AAAA, DD-MM-AAAA o AAAA-MM-DD. Usa pesos enteros y una descripción de hasta 80 caracteres. Cada fila debe ocupar una línea. Ejemplo ficticio para noviembre de 2025.

```csv
Fecha;Descripción;Cargo;Abono
01/11/2025;Sueldo;;800000
02/11/2025;Compra de ejemplo;15990;
03/11/2025;Pago tarjeta;27500;
```

También se admite una columna Monto con signo en lugar de Cargo y Abono. Exporta las planillas como CSV antes de usarlas. Confirma que los valores estén en CLP. El lector rechaza divisas ajenas identificadas y fracciones. Ante una fila inválida corrige el archivo y vuelve a cargarlo.

Ingresa el saldo inicial y, opcionalmente, el saldo de cierre informado por el banco. La vista compara el cierre calculado del archivo con el de Luka y proyecta la diferencia tras la selección. Cuenta los traspasos bancarios y excluye crédito y efectivo. El archivo y los saldos quedan en la página hasta cerrar el diálogo. El saldo inicial sirve para esta comparación puntual y no se arrastra al siguiente mes.

Las coincidencias por fecha, monto y descripción se asignan una a una. Si cambia la glosa, revisa la advertencia antes de agregar una fila. Una diferencia total de cero puede ocultar movimientos que se compensan. Revisa las filas sin pareja. Se envían al Worker solo las filas marcadas con sus descripciones y categorías, hasta 40 por lote. Evita descripciones con identificadores personales. La repetición de una misma fila se identifica por fecha, importe, texto y número de aparición. Cambiar estos datos en otro archivo puede producir un duplicado. **Exportar mes** genera un CSV local de todos los movimientos del periodo, incluidos efectivo y crédito.

## API del propietario

- GET `/api/imports` muestra hasta 50 pendientes. Actualiza la bandeja para ver más tras resolverlos. Con `?summary=1` devuelve `items` y `connection` con indicadores de configuración, modo y última entrega en segundos Unix, sin exponer credenciales ni direcciones.
- POST `/api/imports/:id` acepta `{"action":"retry"}`, `{"action":"dismiss"}` o `{"action":"confirm","category":"Alimentación","remember":true}`. Añade `date` en formato ISO para transferencias sin fecha. Una resolución repetida devuelve 409.
- GET `/api/movements?month=2026-12` devuelve el mes solicitado.
- POST `/api/movements` recibe fecha ISO local, comercio, importe entero en CLP y categoría. Los ingresos son positivos con categoría Ingreso. Los gastos son negativos. Los traspasos llevan categoría Traspaso y las devoluciones llevan monto positivo con categoría de gasto. El campo opcional `account` admite Manual, Crédito o Efectivo.
- PUT `/api/movements/:id` edita los campos anteriores y conserva el origen importado y la hora. DELETE con cuerpo JSON vacío elimina un movimiento. PATCH permite cambiar la categoría de un gasto.
- POST `/api/statement` recibe un arreglo de filas con los campos del movimiento y `occurrence` desde 1. El Worker valida el lote completo antes de escribir en D1.

Las escrituras requieren JSON y un encabezado Origin igual al origen del Worker. El siguiente cuerpo es un ejemplo ficticio para POST.

```json
{"date":"2026-12-04","merchant":"Feria","amount":-5300,"category":"Alimentación"}
```
