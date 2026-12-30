<script setup lang="ts">
import { ref } from 'vue'
import { Plus, X } from '@lucide/vue'
import { useLedger } from '../store'
import { categoryNames, type Category } from '../ledger'
import { today } from '../private'
const store = useLedger()
const modal = ref<HTMLDialogElement>()
const income = ref(false)
const merchant = ref('')
const amount = ref<number>()
const date = ref(today())
const category = ref<Category>('Alimentación')
const error = ref(false)
function open() {
  error.value = false
  income.value = false
  merchant.value = ''
  amount.value = undefined
  date.value = today()
  modal.value?.showModal()
}
async function submit() {
  if (store.saving || !amount.value || !merchant.value.trim()) return
  error.value = false
  try {
    await store.add({
      date: date.value,
      merchant: merchant.value.trim(),
      amount: income.value ? amount.value : -amount.value,
      category: income.value ? 'Ingreso' : category.value,
    })
    modal.value?.close()
  } catch {
    error.value = true
  }
}
</script>
<template>
  <button class="add" @click="open"><Plus :size="17" /> Registrar</button>
  <dialog ref="modal" aria-labelledby="entry-title" @cancel="store.saving && $event.preventDefault()">
    <form class="grid gap-4" @submit.prevent="submit">
      <div class="flex justify-between items-center">
        <h2 id="entry-title">Nuevo movimiento</h2>
        <button
          type="button"
          class="icon"
          aria-label="Cerrar"
          :disabled="store.saving"
          @click="modal?.close()"
        >
          <X :size="18" />
        </button>
      </div>
      <fieldset class="grid grid-cols-2 gap-2" :disabled="store.saving">
        <button type="button" :aria-pressed="!income" @click="income = false">Gasto</button>
        <button type="button" :aria-pressed="income" @click="income = true">Ingreso</button>
      </fieldset>
      <label
        >{{ income ? 'Descripción' : 'Comercio' }}<input required maxlength="80" v-model="merchant"
      /></label>
      <label
        >Monto en CLP<input
          required
          v-model.number="amount"
          type="number"
          inputmode="numeric"
          min="1"
          max="999999999"
          step="1"
      /></label>
      <label>Fecha<input required type="date" v-model="date" min="2000-01-01" :max="today()" /></label>
      <label v-if="!income"
        >Categoría<select v-model="category">
          <option v-for="name in categoryNames" :key="name">{{ name }}</option>
        </select></label
      >
      <p v-if="error" role="alert">
        No pudimos confirmar el registro. Revisa tus movimientos antes de volver a intentarlo.
      </p>
      <button class="add" :disabled="store.saving || !merchant.trim()">
        {{ store.saving ? 'Guardando…' : 'Guardar' }}
      </button>
    </form>
  </dialog>
</template>
<style scoped>
.add {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: var(--accent);
  color: var(--card);
  padding: 12px 16px;
  border-radius: 12px;
  font-weight: 800;
}
.heading > .add {
  margin-left: auto;
}
label,
input,
select {
  display: block;
  width: 100%;
  min-width: 0;
}
input,
select {
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px;
  font-size: 16px;
  margin-top: 5px;
}
@media (max-width: 650px) {
  .heading > .add {
    order: 2;
    width: 100%;
  }
}
</style>
