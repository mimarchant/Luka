<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import {
  ArrowRight,
  ArrowRightLeft,
  Tag,
  ShoppingBag,
  ShoppingCart,
  House,
  Car,
  Popcorn,
  Zap,
  Wallet,
  Search,
  X,
  ChevronRight,
} from '@lucide/vue'
import { useLedger } from '../store'
import NewEntry from './NewEntry.vue'
import { kind, categories, categoryNames, type Movement, type Category } from '../ledger'
const icons = {
  Hogar: House,
  Alimentación: ShoppingCart,
  Transporte: Car,
  Compras: ShoppingBag,
  Ocio: Popcorn,
  Servicios: Zap,
  'Sin categoría': Tag,
  Ingreso: Wallet,
  Traspaso: ArrowRightLeft,
}
const props = defineProps<{ compact?: boolean }>()
const store = useLedger()
const rows = computed(() => (props.compact ? store.rows.filter((row) => kind(row) === 'Gasto').slice(0, 5) : store.visible))
const selected = ref<Movement>()
const dialog = ref<HTMLDialogElement>()
const dateFormat = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
function color(row: Movement) {
  return row.category === 'Traspaso'
    ? '#589ef8'
    : row.category === 'Ingreso'
      ? '#17b398'
      : categories[row.category]
}
function amount(row: Movement) {
  if (kind(row) === 'Gasto') return store.money(Math.abs(row.amount))
  return (row.amount > 0 && !store.hidden ? '+' : '') + store.money(row.amount)
}
const editor = ref<InstanceType<typeof NewEntry>>()
async function detail(row: Movement) {
  if (store.isPrivate) return editor.value?.open(row)
  error.value = false
  selected.value = row
  await nextTick()
  dialog.value?.showModal()
}
const error = ref(false)
async function change(id: string, category: Category) {
  error.value = false
  try {
    await store.change(id, category)
    dialog.value?.close()
  } catch {
    error.value = true
  }
}
</script>
<template>
  <section class="panel activity">
    <div v-if="compact" class="flex justify-between items-center">
      <h2>Últimos gastos</h2>
      <button class="link" @click="store.navigate('Movimientos')">
        Ver todos <ArrowRight :size="16" />
      </button>
    </div>
    <div v-else class="filters flex flex-wrap gap-3">
      <label class="flex gap-2 items-center flex-1"
        ><Search :size="19" />
        <input
          type="search"
          aria-label="Buscar movimientos"
          placeholder="Buscar movimientos"
          v-model="store.query"
        />
      </label>
      <select aria-label="Filtrar por categoría" v-model="store.filter">
        <option value="">Todas las categorías</option>
        <option
          v-for="name in [...categoryNames, 'Ingreso', ...(store.isPrivate ? ['Traspaso'] : [])]"
          :key="name"
        >
          {{ name }}
        </option>
      </select>
    </div>
    <p v-if="compact && !rows.length" class="py-6 text-center muted">Aún no hay gastos este mes.</p>
    <p v-else-if="!store.rows.length" class="py-10 text-center">Aún no hay movimientos este mes.</p>
    <p v-else-if="!rows.length" class="py-10 text-center">
      Sin resultados.
      <button class="link" @click="store.navigate('Movimientos')">Limpiar filtros</button>
    </p>
    <button
      v-for="row in rows"
      :key="row.id"
      class="movement flex items-center w-full text-left"
      @click="detail(row)"
    >
      <span class="badge" :style="{ '--color': color(row) }"
        ><component :is="icons[row.category]" :size="20"
      /></span>
      <span class="grow wrap-anywhere"
        >{{ row.merchant
        }}<small
          >{{ kind(row) === 'Devolución' ? 'Devolución · ' : '' }}{{ row.category }} ·
          {{ dateFormat.format(new Date(row.date)) }}</small
        ></span
      >
      <b :class="{ positive: row.amount > 0 }">{{ amount(row) }}</b><ChevronRight
        :size="16"
        class="muted"
      />
    </button>
    <NewEntry v-if="store.isPrivate" editor ref="editor" />
    <dialog v-else ref="dialog" aria-labelledby="merchant">
      <template v-if="selected">
        <div class="flex items-center justify-between">
          <h2 id="merchant">{{ selected.merchant }}</h2>
          <button class="icon" aria-label="Cerrar" @click="dialog?.close()"><X :size="18" /></button>
        </div>
        <small
          >{{ selected.method }} · {{ selected.date.split('-').reverse().join('/')
          }}{{ selected.purchaseTime ? ' · ' + selected.purchaseTime : '' }}</small
        >
        <b class="block text-3xl my-5">{{ amount(selected) }}</b>
        <p role="alert" v-if="error">No se pudo guardar. Revisa la conexión.</p>
        <fieldset :disabled="store.saving" v-if="selected.amount < 0">
          <legend>Categoría del gasto</legend>
          <div class="grid grid-cols-2 gap-2 mt-3">
            <button
              v-for="name in categoryNames"
              :key="name"
              :aria-pressed="name === selected.category"
              @click="change(selected.id, name)"
            >
              {{ name }}
            </button>
          </div>
        </fieldset>
      </template>
    </dialog>
  </section>
</template>
