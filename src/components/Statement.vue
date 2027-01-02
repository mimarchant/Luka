<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FileSpreadsheet, Download, X } from '@lucide/vue'
import { api } from '../private'
import { useLedger } from '../store'
import { categoryNames, refundCategories, kind } from '../ledger'
import { batchLines, onStatement, exportCsv, parseStatement, reconcile, type Line } from '../statement'

const store = useLedger()
const modal = ref<HTMLDialogElement>()
const picker = ref<HTMLInputElement>()
const lines = ref<Line[]>([])
const selected = ref<Line[]>([])
const opening = ref<number | ''>('')
const closing = ref<number | ''>('')
const message = ref('')
const busy = ref(false)
const preview = computed(() => reconcile(lines.value, store.rows))
const matched = computed(() => preview.value.choices.filter((c) => c.match).length)
const pending = computed(() => preview.value.choices.filter((c) => !c.match))
const ready = computed(() => !busy.value && !store.loadError && !store.loading)
const bankRows = computed(() => store.rows.filter(onStatement))
function sum(rows: { amount: number }[]) {
  return rows.reduce((n, row) => n + row.amount, 0)
}
const results = computed(() => {
  if (
    closing.value !== '' &&
    (!Number.isSafeInteger(closing.value) || Math.abs(closing.value) > 999999999999)
  )
    return
  if (
    opening.value === '' ||
    !Number.isSafeInteger(opening.value) ||
    Math.abs(opening.value) > 999999999999
  )
    return
  const fromFile = opening.value + sum(lines.value)
  const recorded = opening.value + sum(bankRows.value)
  const projected = recorded + sum(selected.value)
  return {
    fromFile,
    recorded,
    projected,
    difference: (closing.value === '' ? fromFile : closing.value) - projected,
  }
})
function reset() {
  if (picker.value) picker.value.value = ''
  lines.value = []
  selected.value = []
  message.value = ''
  opening.value = closing.value = ''
}
watch(() => store.monthKey, reset)
async function read(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return

  lines.value = []
  selected.value = []
  message.value = ''
  busy.value = true
  try {
    if (file.size > 1024 * 1024) throw new Error('El archivo supera 1 MB.')
    lines.value = parseStatement(await file.text(), store.monthKey)
  } catch (error) {
    message.value = error instanceof Error ? error.message : 'No pudimos leer el archivo.'
  } finally {
    busy.value = false
  }
}
async function save() {
  if (!ready.value || !selected.value.length || selected.value.length > 40) return
  busy.value = true
  message.value = ''
  try {
    const { inserted } = await api<{ inserted: number }>(
      '/statement',
      'POST',
      batchLines(preview.value.choices, selected.value),
    )
    message.value =
      'Registrados ' + inserted + ' de ' + selected.value.length + '. Los ya importados se omiten.'
    selected.value = []
    await store.refresh()
    if (store.loadError) message.value += ' Recarga para actualizar los totales.'
  } catch {
    message.value = 'No pudimos confirmar la importación. Revisa los movimientos antes de reintentar.'
  } finally {
    busy.value = false
  }
}
function download() {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([exportCsv(store.rows)], { type: 'text/csv;charset=utf-8' }))
  link.download = 'Luka-' + store.monthKey + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
</script>
<template>
  <div class="flex items-center justify-between mb-4 flex-wrap gap-3">
    <button class="link" :disabled="!ready" @click="modal?.showModal()">
      <FileSpreadsheet :size="17" />Conciliar cartola
    </button>
    <button class="link" :disabled="!ready || !store.rows.length || store.hidden" @click="download">
      <Download :size="16" />{{ store.hidden ? 'Muestra los montos para exportar' : 'Exportar mes' }}
    </button>
  </div>
  <dialog
    ref="modal"
    aria-labelledby="statement-title"
    @cancel="busy && $event.preventDefault()"
    @close="reset"
  >
    <div class="flex items-center justify-between">
      <h2 id="statement-title">Conciliar cartola</h2>
      <button class="icon" aria-label="Cerrar" :disabled="busy" @click="modal?.close()">
        <X :size="18" />
      </button>
    </div>
    <p class="mt-2">{{ store.months[store.month] }} · Cuenta en CLP</p>
    <small
      >Elige un CSV con Fecha, Descripción y Monto con signo, o Cargo y Abono. Solo se guardan las filas
      que marques. Al cerrar se descartan el archivo y los saldos.</small
    >
    <input
      class="w-full my-3"
      ref="picker"
      aria-label="Cartola CSV"
      :disabled="!ready"
      type="file"
      @click="($event.target as HTMLInputElement).value = ''"
      accept=".csv,.tsv,text/csv"
      @change="read"
    />
    <div class="grid grid-cols-2 gap-3 items-end">
      <label
        >Saldo inicial<input type="number" step="1" v-model="opening" placeholder="En pesos"
      /></label>
      <label>Saldo final<input type="number" step="1" v-model="closing" placeholder="Opcional" /></label>
    </div>
    <p v-if="message" class="mt-3" role="status">{{ message }}</p>
    <template v-if="lines.length && !store.loadError && !store.loading">
      <div class="summary my-4">
        <template v-if="results">
          <div>
            Según CSV <b>{{ store.money(results.fromFile) }}</b>
          </div>
          <div>
            Según Luka <b>{{ store.money(results.recorded) }}</b>
          </div>
          <div>
            Con selección <b>{{ store.money(results.projected) }}</b>
          </div>
          <div>
            Diferencia con {{ closing === '' ? 'CSV' : 'banco' }}
            <b>{{ store.money(results.difference) }}</b>
          </div>
          <p v-if="closing !== '' && results.fromFile !== closing">
            El CSV y el saldo final del banco difieren. Revisa si faltan filas.
          </p>
        </template>
        <p v-else>Ingresa el saldo inicial en pesos enteros para comparar los saldos.</p>
        <small
          >Se incluyen traspasos y se excluyen operaciones en efectivo y a crédito. Compara una sola
          cuenta a la vez.</small
        >
      </div>
      <p>{{ matched }} de {{ lines.length }} coinciden en fecha, monto y descripción.</p>
      <details v-if="preview.unmatched.length" class="my-2">
        <summary>Solo en Luka o con otra descripción ({{ preview.unmatched.length }})</summary>
        <small v-for="row in preview.unmatched" :key="row.id"
          >{{ row.date }} · {{ row.merchant }} · {{ store.money(row.amount) }}</small
        >
      </details>
      <small v-if="pending.length"
        >Revisa cada fila. Si ya registraste las compras de tu tarjeta, clasifica el pago como traspaso.
        Para devoluciones elige la categoría original.</small
      >
      <article v-for="{ line, candidates, index } in pending" :key="index">
        <label class="flex items-center gap-2">
          <input
            type="checkbox"
            v-model="selected"
            :value="line"
            :disabled="!ready || (selected.length >= 40 && !selected.includes(line))"
          />
          <span class="grow wrap-anywhere"
            >{{ line.merchant }}<small>{{ line.date }}</small></span
          >
          <b>{{ store.money(line.amount) }}</b>
        </label>
        <small v-if="candidates.length"
          >Posible duplicado por fecha y monto en Luka ·
          {{ candidates.map((c) => c.merchant).join(', ') }}</small
        >
        <small v-if="line.occurrence > 1"
          >Fila repetida en el CSV. Verifica que sean operaciones distintas.</small
        >
        <label v-if="selected.includes(line)" class="block mt-2"
          >{{ kind(line) }}
          <select v-model="line.category" :disabled="busy">
            <option v-if="line.amount > 0">Ingreso</option>
            <option>Traspaso</option>
            <option
              v-for="name in line.amount > 0 ? refundCategories : categoryNames"
              :key="name"
              :value="name"
            >
              {{ line.amount > 0 ? 'Devolución · ' : '' }}{{ name }}
            </option>
          </select>
        </label>
      </article>
      <footer v-if="pending.length">
        <button :disabled="!ready || !selected.length" @click="save">
          Importar selección ({{ selected.length }} de 40)
        </button>
      </footer>
    </template>
  </dialog>
</template>
<style scoped>
dialog {
  width: min(540px, 95%);
  max-height: 90dvh;
  font-size: 14px;
  overflow-wrap: anywhere;
}
input[type='number'],
select {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 9px;
  font-size: 16px;
}
input[type='checkbox'] {
  accent-color: var(--accent);
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}
input::file-selector-button,
footer button {
  background: var(--accent);
  color: var(--card);
  padding: 10px 12px;
  font-weight: 800;
  border-radius: 12px;
  margin-right: 8px;
}
.summary {
  background: var(--wash);
  padding: 14px;
  border-radius: 12px;
}
.summary div {
  display: flex;
  justify-content: space-between;
  gap: 6px;
}
article {
  border-top: 1px solid var(--line);
  padding: 14px 0;
}
footer {
  position: sticky;
  bottom: -24px;
  background: var(--card);
  padding: 12px 0;
}
footer button {
  width: 100%;
}
small {
  display: block;
  margin-top: 5px;
}
</style>
