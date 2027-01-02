import type { Movement } from './ledger'
export const isPrivate = import.meta.env.MODE === 'private'
export type Entry = Omit<Movement, 'id' | 'method' | 'purchaseTime'> & { account?: string; remember?: boolean }

export async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return api<T>('/movements' + path, method, body)
}
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    cache: 'no-store',
    redirect: 'error',
    mode: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: JSON.stringify(body),
  })
  if (response.status === 401) window.location.replace('/')
  if (!response.ok) throw new Error('request failed')
  return response.json()
}
