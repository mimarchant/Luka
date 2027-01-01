import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import { Miniflare, Response } from 'miniflare'

// Node's fetch accepts redirect modes that Workers may reject before making a request.
test('the deployed Workers compatibility date supports reading mail without following redirects', async () => {
  const compatibilityDate = readFileSync('wrangler.jsonc', 'utf8').match(
    /"compatibility_date"\s*:\s*"([\d-]+)"/,
  )[1]
  const reader = stripTypeScriptTypes(readFileSync('worker/resend.ts', 'utf8'))
  const calls = []
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: 'reader',
          compatibilityDate,
          manifest: {
            mainModule: 'test.mjs',
            modules: {
              'test.mjs': {
                type: 'esm',
                contents: `
                  import { fetchMessage } from './resend.mjs'
                  export default {
                    async fetch() {
                      try {
                        return Response.json(await fetchMessage('example-id', 'dummy'))
                      } catch (error) {
                        return Response.json({ reason: error.reason }, { status: 503 })
                      }
                    }
                  }
                `,
              },
              'resend.mjs': { type: 'esm', contents: reader },
            },
          },
          env: {},
          exports: {},
        },
        dev: {
          outboundService: {
            type: 'fetcher',
            handler(request) {
              calls.push(request)
              if (calls.length === 2) return Response.redirect('https://elsewhere.invalid/', 302)
              return Response.json({ id: 'example-id', text: 'Example' })
            },
          },
        },
      },
    ],
  })
  try {
    const read = async () => (await mf.dispatchFetch('https://luka.example.org')).json()
    assert.deepEqual(await read(), { id: 'example-id', text: 'Example' })
    assert.match(calls[0].headers.get('user-agent'), /^Luka\//)
    assert.deepEqual(await read(), { reason: 'read_http_302' })
    assert.equal(calls.length, 2)
  } finally {
    await mf.dispose()
  }
})
