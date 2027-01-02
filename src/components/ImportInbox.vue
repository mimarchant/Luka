<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { Inbox, X, RotateCw } from '@lucide/vue'
import NoticeCheck from './NoticeCheck.vue'
import type { Connection } from '../notice'
import { today } from '../dates'
import { api } from '../private'
import { categoryNames, type Category } from '../ledger'
import { useLedger } from '../store'

type Notice = {
  emailId: string
  receivedAt: number
  remember?: boolean
} & (
  | {
      status: 'received'
      reason:
        | 'sender_changed'
        | 'transfer_unconfigured'
        | 'unconfigured'
        | 'read_failed'
        | 'mismatch'
        | `read_http_${number}`
        | null
    }
  | { status: 'unsupported' }
  | {
      status: 'review'
      merchant: string
      category: Category | 'Traspaso' | null
      method: string
      suppliedDate?: string
      date: string | null
      purchaseTime: string | null
      amount: number
      reason: 'unknown' | 'duplicate' | 'confirm'
    }
)
const store = useLedger()
const connection = ref<Connection>()
const opened = ref(false)
const items = ref<Notice[]>([])
const modal = ref<HTMLDialogElement>()
const busy = ref(false)
const error = ref(false)

async function update(item?: Notice, action?: 'dismiss' | 'confirm' | 'retry') {
  if (busy.value) return
  busy.value = true
  error.value = false
  try {
    if (item) {
      await api('/imports/' + encodeURIComponent(item.emailId), 'POST', {
        action,
        category: item.status === 'review' ? item.category : null,
        remember: !!item.remember,
        date: action === 'confirm' && item.status === 'review' ? item.suppliedDate : undefined,
      })

      if (action === 'confirm') await store.refresh()
    }
    const data = await api<{ items: Notice[]; connection: Connection }>('/imports?summary=1')
    items.value = data.items
    connection.value = data.connection
  } catch {
    error.value = true
  } finally {
    busy.value = false
  }
}
function open() {
  opened.value = true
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
let timer: number
onMounted(() => {
  timer = window.setInterval(() => {
    if (
      connection.value?.automatic &&
      !document.hidden &&
      !store.saving &&
      !busy.value &&
      !document.querySelector('dialog[open]')
    ) {
      store.syncPurchases()
      update()
    }
  }, 60000)
  update()
  document.addEventListener('visibilitychange', resume)
})
onUnmounted(() => {
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', resume)
})
</script>
<template>
  <button class="demo flex items-center gap-1" aria-label="Avisos del banco" @click="open">
    <Inbox :size="16" /> Avisos <b v-if="items.length">{{ items.length }}</b>
  </button>
  <dialog ref="modal" @close="opened = false" aria-labelledby="notice-title">
    <div class="flex items-center gap-2">
      <h2 class="grow" id="notice-title">Avisos del banco</h2>
      <button class="icon" :disabled="busy" aria-label="Actualizar avisos" @click="update()">
        <RotateCw :size="17" />
      </button>
      <button class="icon" aria-label="Cerrar" @click="modal?.close()"><X :size="18" /></button>
    </div>
    <NoticeCheck v-if="opened && connection && !error" :connection="connection" />
    <p class="muted mt-3" v-if="items.length">
      Los avisos pendientes quedan fuera del resumen. Verifica cada operación antes de confirmarla.
    </p>
    <p v-if="error" role="alert" class="mt-4">
      No pudimos actualizar los avisos. Revisa tu conexión y vuelve a cargar.
    </p>
    <p v-else-if="busy" role="status" class="mt-4">Actualizando…</p>
    <p
      v-else-if="!items.length && connection?.receiving && connection.reading && connection.lastReceived"
      role="status"
      class="mt-4"
    >
      No hay avisos pendientes.
    </p>
    <article v-for="item in items" :key="item.emailId">
      <template v-if="item.status === 'review'">
        <div class="flex justify-between gap-2">
          <b class="wrap-anywhere">{{ item.merchant }}</b>
          <b class="whitespace-nowrap">{{ store.money(Math.abs(item.amount)) }}</b>
        </div>
        <small v-if="item.date"
          >{{ item.date.split('-').reverse().join('/') }} · {{ item.purchaseTime }} ·
          {{ item.method }}</small
        >
        <label class="block mt-2" v-else
          >Fecha de la transferencia
          <input
            class="block"
            type="date"
            required
            min="2000-01-01"
            :max="today()"
            v-model="item.suppliedDate"
          />
          <small
            >Verifica la fecha y comprueba que la operación aún no esté en tu cartola importada.</small
          >
        </label>
        <small v-if="item.category === 'Traspaso'"
          >Se excluye de los gastos. Si retiraste efectivo, registra las compras por separado.</small
        >
        <p v-if="item.reason === 'duplicate'" class="mt-2">
          Posible duplicado. Ya hay un gasto con la misma fecha y monto.
        </p>
        <label class="block mt-3"
          >Categoría
          <select v-model="item.category" class="w-full mt-1">
            <option value="Traspaso">Traspaso</option>
            <option :value="null" disabled>Elige una categoría</option>
            <option v-for="name in categoryNames" :key="name">{{ name }}</option>
          </select>
        </label>
        <label
          v-if="
            item.method !== 'Transferencia' &&
            item.merchant !== 'Avance en efectivo' &&
            item.category !== 'Sin categoría' &&
            item.category !== 'Traspaso'
          "
          class="flex items-center gap-2 my-3"
          ><input type="checkbox" v-model="item.remember" />Recordar para este comercio</label
        >
      </template>
      <template v-else>
        <b v-if="item.status === 'unsupported'">Formato sin reconocer</b>
        <b v-else-if="item.reason === 'sender_changed'">Remitente inesperado para este asunto</b>
        <b v-else-if="item.reason === 'transfer_unconfigured'">
          Falta configurar el remitente de transferencias
        </b>
        <b v-else-if="item.reason === 'unconfigured'">Lectura sin configurar</b>
        <b v-else-if="item.reason === 'mismatch'"
          >No pudimos validar el destinatario o el identificador</b
        >
        <b v-else-if="item.reason?.startsWith('read_http_')">
          Lectura pendiente · Resend HTTP {{ item.reason.slice('read_http_'.length) }}
        </b>
        <b v-else>Lectura pendiente</b>
        <small
          >Recibido el
          {{
            new Date(item.receivedAt * 1000).toLocaleDateString('es-CL', {
              timeZone: 'America/Santiago',
            })
          }}</small
        >
        <p
          v-if="
            item.status === 'received' &&
            (item.reason === 'read_http_401' || item.reason === 'read_http_403')
          "
          class="my-2"
        >
          Resend rechazó el acceso. Revisa la clave y los permisos de lectura del Worker antes de
          reintentar. El aviso sigue pendiente.
        </p>
        <p v-else-if="item.status === 'received' && item.reason === 'read_http_429'" class="my-2">
          Se alcanzó el límite de solicitudes. Espera unos minutos antes de reintentar.
        </p>
        <p v-else-if="item.status === 'received'" class="my-2">
          Verifica el correo en Gmail y la configuración antes de reintentar. No se registró ningún
          gasto.
        </p>
        <p v-else class="my-2">
          Revisa el correo original. Si corresponde, registra la compra manualmente.
        </p>
      </template>
      <div class="flex justify-between gap-2">
        <button class="link" :disabled="busy" @click="update(item, 'dismiss')">Descartar</button>
        <button
          v-if="item.status === 'received'"
          class="accept"
          :disabled="busy"
          @click="update(item, 'retry')"
        >
          Reintentar lectura
        </button>
        <button
          v-if="item.status === 'review'"
          class="accept"
          :disabled="busy || !item.category || (!item.date && !item.suppliedDate)"
          @click="update(item, 'confirm')"
        >
          {{ item.reason === 'duplicate' ? 'Registrar igual' : 'Confirmar registro' }}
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
input[type='date'] {
  width: 100%;
  padding: 8px;
  font-size: 16px;
}
input[type='checkbox'] {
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
