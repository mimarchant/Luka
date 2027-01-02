import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { monthList, today } from './dates'
import { isPrivate, request, type Entry } from './private'
import { demoMonth, months as demoLabels } from './demo'
import { categoryNames, clp, matches, summarize, type Category, type Movement } from './ledger'

function read(key: string) {
  try {
    return localStorage.getItem('luka:' + key)
  } catch {
    return null
  }
}

function overrides(): Record<string, Category> {
  try {
    const values = JSON.parse(read('categories') || '{}')
    return Object.fromEntries(
      Object.entries(values).filter(([, value]) => categoryNames.includes(value as Category)),
    ) as Record<string, Category>
  } catch {
    return {}
  }
}

export const useLedger = defineStore('ledger', () => {
  const day = ref(today())
  const periods = computed(() => (isPrivate ? monthList(day.value) : []))
  const months = computed(() => (isPrivate ? periods.value.map((item) => item.label) : demoLabels))
  const month = ref(months.value.length - 1)
  const monthKey = computed(() => periods.value[month.value]?.key)
  function syncDay() {
    const follow = month.value === months.value.length - 1
    day.value = today()
    if (follow || month.value >= months.value.length) month.value = months.value.length - 1
  }
  const page = ref<'Resumen' | 'Movimientos' | 'Categorías'>('Resumen')
  const query = ref('')
  const filter = ref<Movement['category'] | ''>('')
  const hidden = ref(read('hidden') === 'true')
  const dark = ref(
    read('dark') === null ? matchMedia('(prefers-color-scheme: dark)').matches : read('dark') === 'true',
  )
  const edits = ref(overrides())
  const storageError = ref(false)
  function save(key: string, value: unknown) {
    try {
      localStorage.setItem('luka:' + key, JSON.stringify(value))
    } catch {
      storageError.value = true
    }
  }
  watch(dark, (value) => save('dark', value))
  watch(hidden, (value) => save('hidden', value))
  watch(edits, (value) => save('categories', value), { deep: true })

  const demoRows = computed(() =>
    demoMonth(month.value).map((row) =>
      row.amount < 0 && edits.value[row.id] ? { ...row, category: edits.value[row.id] } : row,
    ),
  )
  const saved = ref<Movement[]>([])
  const rows = computed(() => (isPrivate ? saved.value : demoRows.value))
  const loading = ref(false)
  const loadError = ref(false)
  const saving = ref(false)
  let sequence = 0
  async function refresh() {
    const current = ++sequence
    loading.value = true
    loadError.value = false
    saved.value = []
    try {
      const data = await request<Movement[]>('?month=' + monthKey.value)
      if (current === sequence) saved.value = data
    } catch {
      if (current === sequence) loadError.value = true
    } finally {
      if (current === sequence) loading.value = false
    }
  }
  if (isPrivate) watch(month, refresh, { immediate: true, flush: 'sync' })
  async function syncPurchases() {
    if (!isPrivate || loading.value || saving.value || loadError.value) return
    const current = ++sequence
    try {
      const data = await request<Movement[]>('?month=' + monthKey.value)
      if (current === sequence && !saving.value) saved.value = data
    } catch {
      // Keep the visible month intact across transient connectivity failures.
    }
  }
  async function change(id: string, category: Category) {
    if (!isPrivate) {
      edits.value[id] = category
      return
    }
    if (!loading.value) sequence++
    saving.value = true
    try {
      const updated = await request<Movement>('/' + encodeURIComponent(id), 'PATCH', { category })
      saved.value = saved.value.map((row) => (row.id === id ? updated : row))
    } finally {
      saving.value = false
    }
  }
  async function add(entry: Entry, id?: string) {
    day.value = today()
    const index = periods.value.findIndex((period) => period.key === entry.date.slice(0, 7))
    if (index < 0) throw new Error('invalid period')
    if (!loading.value) sequence++
    saving.value = true
    try {
      await request<Movement>(id ? '/' + encodeURIComponent(id) : '', id ? 'PUT' : 'POST', entry)
      if (!id) navigate('Resumen')
      if (month.value === index) await refresh()
      else month.value = index
    } finally {
      saving.value = false
    }
  }
  async function remove(id: string) {
    if (!loading.value) sequence++
    saving.value = true
    try {
      await request('/' + encodeURIComponent(id), 'DELETE', {})
      saved.value = saved.value.filter((row) => row.id !== id)
    } finally {
      saving.value = false
    }
  }
  const totals = computed(() => summarize(rows.value))
  const visible = computed(() => rows.value.filter((row) => matches(row, query.value, filter.value)))
  function money(value: number) {
    return hidden.value ? '•••••' : clp(value)
  }
  function navigate(next: typeof page.value, category: typeof filter.value = '') {
    query.value = ''
    filter.value = category
    page.value = next
    window.scrollTo(0, 0)
  }
  return {
    month,
    day,
    syncDay,
    syncPurchases,
    monthKey,
    remove,
    page,
    query,
    filter,
    hidden,
    dark,
    months,
    isPrivate,
    refresh,
    change,
    add,
    loading,
    loadError,
    saving,
    storageError,
    rows,
    totals,
    visible,
    money,
    navigate,
  }
})
