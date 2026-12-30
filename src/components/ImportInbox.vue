<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { Inbox, X, RotateCw } from '@lucide/vue'
import { api } from '../private'
import { categoryNames, type Category } from '../ledger'
import { useLedger } from '../store'

type Notice = {
  emailId: string
  receivedAt: number
  remember?: boolean
} & (
  | { status: 'unsupported' }
  | {
      status: 'review'
      merchant: string
      category: Category | null
      date: string
      purchaseTime: string
      amount: number
      reason: 'unknown' | 'duplicate' | 'confirm'
    }
)
const store = useLedger()
const items = ref<Notice[]>([])
const modal = ref<HTMLDialogElement>()
const busy = ref(false)
const error = ref(false)

async function update(item?: Notice, action?: 'dismiss' | 'confirm') {
  if (busy.value) return
  busy.value = true
  error.value = false
  try {
    if (item) {
      await api('/imports/' + encodeURIComponent(item.emailId), 'POST', {
        action,
        category: item.status === 'review' ? item.category : null,
        remember: !!item.remember,
      })
      items.value = items.value.filter((row) => row.emailId !== item.emailId)
      if (action === 'confirm') await store.refresh()
    } else {
      items.value = await api<Notice[]>('/imports')
    }
  } catch {
    error.value = true
  } finally {
    busy.value = false
  }
}
function open() {
  modal.value?.showModal()
  update()
}
function resume() {
  if (
    document.visibilityState === 'visible' &&
    !document.querySelector('dialog[open]') &&
    !store.saving
  ) {
    update()
    store.refresh()
  }
}
onMounted(() => {
  update()
  document.addEventListener('visibilitychange', resume)
})
onUnmounted(() => document.removeEventListener('visibilitychange', resume))
</script>
<template>
  <button class="demo flex items-center gap-1" aria-label="Avisos de compras" @click="open">
    <Inbox :size="16" /> Avisos <b v-if="items.length">{{ items.length }}</b>
  </button>
  <dialog ref="modal" aria-labelledby="notice-title">
    <div class="flex items-center gap-2">
      <h2 class="grow" id="notice-title">Avisos de compras</h2>
      <button class="icon" :disabled="busy" aria-label="Actualizar avisos" @click="update()">
        <RotateCw :size="17" />
      </button>
      <button class="icon" aria-label="Cerrar" @click="modal?.close()"><X :size="18" /></button>
    </div>
    <p class="muted mt-3">
      Los avisos pendientes no afectan tu saldo. Verifica cada compra antes de confirmarla.
    </p>
    <p v-if="error" role="alert" class="mt-4">
      No pudimos actualizar los avisos. Revisa tu conexión y vuelve a cargar.
    </p>
    <p v-else-if="busy" role="status" class="mt-4">Actualizando…</p>
    <p v-else-if="!items.length" role="status" class="mt-4">No hay avisos pendientes.</p>
    <article v-for="item in items" :key="item.emailId">
      <template v-if="item.status === 'review'">
        <div class="flex justify-between gap-2">
          <b class="wrap-anywhere">{{ item.merchant }}</b>
          <b class="whitespace-nowrap">{{ store.money(item.amount) }}</b>
        </div>
        <small>{{ item.date.split('-').reverse().join('/') }} · {{ item.purchaseTime }}</small>
        <p v-if="item.reason === 'duplicate'" class="mt-2">
          Posible duplicado. Ya hay un gasto con el mismo comercio, fecha y monto.
        </p>
        <label class="block mt-3"
          >Categoría
          <select v-model="item.category" class="w-full mt-1">
            <option :value="null" disabled>Elige una categoría</option>
            <option v-for="name in categoryNames" :key="name">{{ name }}</option>
          </select>
        </label>
        <label class="flex items-center gap-2 my-3"
          ><input type="checkbox" v-model="item.remember" />Recordar para este comercio</label
        >
      </template>
      <template v-else>
        <b>Formato sin reconocer</b>
        <small
          >Recibido el
          {{
            new Date(item.receivedAt * 1000).toLocaleDateString('es-CL', {
              timeZone: 'America/Santiago',
            })
          }}</small
        >
        <p class="my-2">Revisa el correo original. Si corresponde, registra la compra manualmente.</p>
      </template>
      <div class="flex justify-between gap-2">
        <button class="link" :disabled="busy" @click="update(item, 'dismiss')">Descartar</button>
        <button
          v-if="item.status === 'review'"
          class="accept"
          :disabled="busy || !item.category"
          @click="update(item, 'confirm')"
        >
          {{ item.reason === 'duplicate' ? 'Registrar igual' : 'Confirmar gasto' }}
        </button>
      </div>
    </article>
  </dialog>
</template>
<style scoped>
.demo {
  min-height: 36px;
  color: var(--accent);
  background: var(--wash);
}
.demo b {
  font-weight: 800;
}
article {
  margin-top: 18px;
  border-top: 1px solid var(--line);
  padding-top: 18px;
}
input {
  width: 18px;
  height: 18px;
  accent-color: var(--accent);
}
.accept {
  background: var(--accent);
  color: var(--card);
  padding: 10px 14px;
  border-radius: 12px;
  font-weight: 800;
}
</style>
