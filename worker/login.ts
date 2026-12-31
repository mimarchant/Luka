import type { Context } from 'hono'
import { html } from 'hono/html'

// Only this public page loads Google Identity Services. The ledger stays behind the session check.
export function loginPage(c: Context, client: string, challenge: string, scriptNonce: string) {
  c.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
  c.header(
    'Content-Security-Policy',
    [
      "default-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "script-src 'nonce-" + scriptNonce + "' https://accounts.google.com/gsi/client",
      "style-src 'unsafe-inline' https://accounts.google.com/gsi/style",
      "connect-src 'self' https://accounts.google.com/gsi/",
      'frame-src https://accounts.google.com/gsi/',
      "img-src 'self' data:",
      "manifest-src 'self'",
    ].join('; '),
  )
  return c.html(
    html`<!doctype html>
      <html lang="es-CL">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="theme-color" content="#073c39" />
          <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
          <link rel="manifest" href="/manifest.webmanifest" />
          <title>Entrar a Luka</title>
          <style>
            * {
              box-sizing: border-box;
            }
            body {
              margin: 0;
              min-height: 100dvh;
              display: grid;
              place-items: center;
              background: #073c39;
              color: #142629;
              font:
                16px/1.5 system-ui,
                sans-serif;
              padding: 16px;
            }
            main {
              width: min(100%, 390px);
              text-align: center;
              padding: 38px 18px 26px;
              background: white;
              border-radius: 26px;
            }
            header {
              display: flex;
              align-items: center;
              justify-content: center;
              gap: 10px;
              font-weight: 800;
              font-size: 29px;
              letter-spacing: -1.6px;
            }
            h1 {
              font-size: 23px;
              letter-spacing: -0.8px;
              margin: 28px 0 4px;
            }
            p {
              color: #52636b;
              margin: 0 auto 24px;
              max-width: 29ch;
              font-size: 15px;
            }
            #google {
              display: flex;
              justify-content: center;
              min-height: 44px;
            }
            #status {
              margin: 12px auto;
              color: #904020;
            }
            small {
              display: block;
              margin: 22px auto 0;
              border-top: 1px solid #e3e9ec;
              padding-top: 18px;
              color: #52636b;
            }
            a {
              color: #007665;
              font-weight: 650;
            }
          </style>
        </head>
        <body>
          <main>
            <header><img src="/luka.svg" alt="" width="44" height="44" />Luka</header>
            <h1>Tus finanzas personales</h1>
            <p>Usa la cuenta de Google autorizada para ver tus movimientos.</p>
            <div id="google" data-client="${client}" data-challenge="${challenge}"></div>
            <p role="status" id="status">Cargando Google…</p>
            <a href="/" hidden id="retry">Volver a intentar</a>
            <noscript>Activa JavaScript para iniciar sesión.</noscript>
            <small>El inicio de sesión no da acceso a tus correos de Gmail.</small>
          </main>
          <script nonce="${scriptNonce}">
            const button = document.getElementById('google')
            const message = document.getElementById('status')
            const retry = document.getElementById('retry')
            function failed() {
              message.textContent = 'No pudimos iniciar sesión. Revisa la cuenta y la conexión.'
              retry.hidden = false
            }
            async function enter({ credential }) {
              message.textContent = 'Verificando tu cuenta…'
              try {
                const response = await fetch('/auth/google', {
                  method: 'POST',
                  mode: 'same-origin',
                  redirect: 'error',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ credential }),
                })
                if (response.status === 204) return location.replace('/')
              } catch {}
              failed()
            }
            const script = document.createElement('script')
            script.src = 'https://accounts.google.com/gsi/client?hl=es'
            script.onerror = failed
            script.onload = () => {
              try {
                google.accounts.id.initialize({
                  client_id: button.dataset.client,
                  nonce: button.dataset.challenge,
                  callback: enter,
                })
                google.accounts.id.renderButton(button, {
                  size: 'large',
                  shape: 'pill',
                  text: 'signin_with',
                })
                message.textContent = ''
              } catch {
                failed()
              }
            }
            document.head.append(script)
          </script>
        </body>
      </html>`,
  )
}
