export interface Received {
  id: string
  from: string
  subject: string
  authentication?: { dmarc?: string } | null
  received_for?: string[]
  to?: string[]
  text?: string | null
  html?: string | null
}

export class ReadFailure extends Error {
  readonly reason: string

  constructor(status?: number) {
    super('Resend unavailable')
    this.reason =
      status && Number.isInteger(status) && status >= 300 && status < 600
        ? 'read_http_' + status
        : 'read_failed'
  }
}

export async function fetchMessage(id: string, apiKey: string) {
  const response = await fetch(
    'https://api.resend.com/emails/receiving/' + id + '?html_format=cid',
    {
      headers: {
        Authorization: 'Bearer ' + apiKey.trim(),
        'User-Agent': 'Luka/0.1.0',
        Accept: 'application/json',
      },
      // Workers rejects 'error' with our compatibility date. Never forward the API key.
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    },
  )
  if (!response.ok) throw new ReadFailure(response.status)
  return (await response.json()) as Received
}
