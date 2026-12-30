import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { demoMonth, months } from './demo'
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
  const month = ref(months.length - 1)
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

  const rows = computed(() =>
    demoMonth(month.value).map((row) =>
      row.amount < 0 && edits.value[row.id] ? { ...row, category: edits.value[row.id] } : row,
    ),
  )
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
    page,
    query,
    filter,
    hidden,
    dark,
    edits,
    storageError,
    rows,
    totals,
    visible,
    money,
    navigate,
  }
})
