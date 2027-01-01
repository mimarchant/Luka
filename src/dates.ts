export function today(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' }).format(now)
}
export function monthList(day = today()) {
  const [year, month] = day.split('-').map(Number)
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

export function validDate(date: unknown): date is string {
  if (typeof date !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(date)) return false
  const instant = new Date(date)
  return Number.isFinite(instant.valueOf()) && instant.toISOString().slice(0, 10) === date
}
