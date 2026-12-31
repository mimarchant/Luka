import type { Movement } from './ledger'
export const isPrivate = import.meta.env.MODE === 'private'
export type Entry = Omit<Movement, 'id' | 'method'>

export function today() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' }).format(new Date())
}
export function monthList() {
  const [year, month] = today().split('-').map(Number)
  const format = new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric' })
  return Array.from({ length: (year - 2000) * 12 + month }, (_, i) => {
    const date = new Date(2000, i, 1)
    const label = format.format(date).replace(' de ', ' ')
    return {
      label: label[0].toUpperCase() + label.slice(1),
      key: date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0'),
    }
  })
}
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
