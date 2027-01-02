<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { Plus, X } from '@lucide/vue'
import { useLedger } from '../store'
import { kind, categoryNames, refundCategories, type Category, type Movement } from '../ledger'
import { today } from '../dates'
defineProps<{ editor?: boolean }>()
const title = useId()
const editing = ref<Movement>()
const deleting = ref(false)
const store = useLedger()
const modal = ref<HTMLDialogElement>()
const type = ref<ReturnType<typeof kind>>('Gasto')
const account = ref('Manual')
const remember = ref(false)
const reveal = ref(false)
const merchant = ref('')
const amount = ref<number>()
const date = ref(today())
const category = ref<Category>('Alimentación')
watch(type, (value) => {
  if (value === 'Devolución' && category.value === 'Sin categoría') category.value = 'Compras'
})
const error = ref(false)
const maxDate = ref(today())
function open(row?: Movement) {
  error.value = deleting.value = false
  remember.value = false
  editing.value = row
  reveal.value = !row || !store.hidden
  account.value = row?.method ?? 'Manual'
  type.value = row ? kind(row) : 'Gasto'
  merchant.value = row?.merchant ?? ''
  amount.value = row ? Math.abs(row.amount) : undefined
  maxDate.value = today()
  date.value = row?.date ?? maxDate.value
  category.value =
    row && row.category !== 'Ingreso' && row.category !== 'Traspaso' ? row.category : 'Alimentación'
  modal.value?.showModal()
}
defineExpose({ open })
async function submit() {
  if (store.saving) return
  error.value = false
  try {
    if (deleting.value && editing.value) {
      await store.remove(editing.value.id)
    } else {
      if (!amount.value || !merchant.value.trim()) return
      await store.add(
        {
          date: date.value,
          account: account.value,
          remember: remember.value && type.value === 'Gasto' && category.value !== 'Sin categoría',
          merchant: merchant.value.trim(),
          amount: ['Gasto', 'Traspaso saliente'].includes(type.value) ? -amount.value : amount.value,
          category:
            type.value === 'Ingreso'
              ? 'Ingreso'
              : type.value.startsWith('Traspaso')
                ? 'Traspaso'
                : category.value,
        },
        editing.value?.id,
      )
    }
    modal.value?.close()
  } catch {
    error.value = true
  }
}
</script>
<template>
  <button v-if="!editor" class="add" @click="open()"><Plus :size="17" /> Registrar gasto</button>
  <dialog ref="modal" :aria-labelledby="title" @cancel="store.saving && $event.preventDefault()">
    <form class="grid gap-4" @submit.prevent="submit">
      <div class="flex justify-between items-center">
        <h2 :id="title">
          {{ deleting ? '¿Eliminar movimiento?' : editing ? 'Editar movimiento' : 'Nuevo movimiento' }}
        </h2>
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
      <template v-if="deleting">
        <p class="wrap-anywhere">
          Se eliminará {{ editing?.merchant }} del historial de Luka. Esta acción es permanente.
        </p>
        <button type="button" class="link" :disabled="store.saving" @click="deleting = false">
          Cancelar
        </button>
      </template>
      <template v-else>
        <label v-if="!editing || (!editing.id.startsWith('resend-') && !editing.id.startsWith('csv-'))">
          Medio de pago<select v-model="account">
            <option value="Manual">Cuenta bancaria</option>
            <option>Crédito</option>
            <option>Efectivo</option>
          </select> </label
        ><small v-else-if="editing">{{ editing.method }} {{ editing.purchaseTime }}</small>
        <label
          >Tipo<select v-model="type">
            <option
              v-for="option in [
                'Gasto',
                'Ingreso',
                'Devolución',
                'Traspaso saliente',
                'Traspaso entrante',
              ]"
              :key="option"
            >
              {{ option }}
            </option>
          </select></label
        >
        <small v-if="type.startsWith('Traspaso')"
          >Úsalo para mover dinero entre tus cuentas o pagar compras de tarjeta que ya
          registraste.</small
        >
        <small v-if="type === 'Devolución'"
          >Descuenta este abono del gasto de la categoría elegida.</small
        >
        <label
          >{{ type === 'Gasto' ? 'Comercio' : 'Descripción'
          }}<input required maxlength="80" v-model="merchant"
        /></label>
        <button type="button" class="link" v-if="!reveal" @click="reveal = true">
          Mostrar monto para editar
        </button>
        <label v-else
          >Monto en CLP<input
            required
            v-model.number="amount"
            type="number"
            inputmode="numeric"
            min="1"
            max="999999999"
            step="1"
        /></label>
        <label
          >Fecha<input
            required
            type="date"
            v-model="date"
            min="2000-01-01"
            :max="maxDate"
            @focus="maxDate = today()"
        /></label>
        <label v-if="type === 'Gasto' || type === 'Devolución'"
          >Categoría<select v-model="category">
            <option
              v-for="name in type === 'Devolución' ? refundCategories : categoryNames"
              :key="name"
            >
              {{ name }}
            </option>
          </select></label
        >
        <label
          class="remember"
          v-if="
            editing?.id.startsWith('resend-') &&
            ['Cuenta', 'Crédito', 'Débito'].includes(editing.method) &&
            editing.merchant !== 'Avance en efectivo' &&
            type === 'Gasto' &&
            category !== 'Sin categoría'
          "
        >
          <input type="checkbox" v-model="remember" /> Recordar categoría para este comercio
        </label>
      </template>
      <p v-if="error" role="alert">
        No pudimos confirmar el registro. Revisa tus movimientos antes de volver a intentarlo.
      </p>
      <button
        class="add"
        :class="{ danger: deleting }"
        :disabled="store.saving || (!deleting && !merchant.trim())"
      >
        {{ store.saving ? 'Guardando…' : deleting ? 'Sí, eliminar' : 'Guardar' }}
      </button>
      <button
        v-if="editing && !deleting"
        type="button"
        class="delete"
        :disabled="store.saving"
        @click="deleting = true"
      >
        Eliminar movimiento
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
.delete {
  color: var(--ink);
  text-decoration: underline;
  padding: 6px;
}
.add.danger {
  background: #aa263a;
  color: white;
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
.remember {
  display: flex;
  gap: 10px;
  align-items: center;
}
.remember input {
  width: 18px;
  height: 18px;
  margin: 0;
}
@media (max-width: 650px) {
  .heading > .add {
    order: 2;
    width: 100%;
  }
}
</style>
