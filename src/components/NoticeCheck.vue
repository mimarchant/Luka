<script setup lang="ts">
import { computed, ref } from 'vue'
import { connectionLabel, parseNotice, samples, type Connection } from '../notice'
import { useLedger } from '../store'
defineProps<{ connection: Connection }>()
const store = useLedger()
const selected = ref(0)
const sample = computed(() => samples[selected.value])
const result = computed(() => parseNotice(sample.value.text, sample.value.subject))
const localTime = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  dateStyle: 'medium',
  timeStyle: 'short',
})
</script>
<template>
  <section class="connection mt-4" aria-label="Recepción de correos">
    <strong>{{ connectionLabel(connection) }}</strong>
    <p v-if="!connection.receiving">
      Luka necesita la dirección de recepción y la firma de Resend. Puedes registrar movimientos o
      importar una cartola mientras tanto.
    </p>
    <p v-else-if="!connection.reading">
      Falta la clave de lectura de Resend o el remitente autorizado. Los avisos recibidos se pueden
      reintentar.
    </p>
    <p v-else-if="!connection.lastReceived">
      Luka tiene los ajustes necesarios. Una entrega de prueba permitirá comprobar la conexión.
    </p>
    <p v-if="connection.lastReceived">
      Última entrega el {{ localTime.format(connection.lastReceived * 1000) }} (Santiago).
    </p>
    <p v-if="connection.reading">
      {{ connection.transferSender ? 'Remitentes configurados para compras y transferencias.' : 'Remitente de transferencias sin configurar.' }}
    </p>
    <p v-if="connection.automatic">
      Las compras verificadas se registran solas. Revisa aquí los posibles duplicados, avances y
      transferencias.
    </p>
    <p v-else>Revisión manual activa.</p>
  </section>
  <details class="mt-2">
    <summary class="link">Probar el lector con un ejemplo</summary>
    <p>Esta prueba usa datos ficticios en tu dispositivo. No envía correos ni registra movimientos.</p>
    <label
      >Tipo de aviso
      <select v-model="selected" class="w-full mt-1">
        <option v-for="(item, index) in samples" :key="item.subject" :value="index">
          {{ item.label }}
        </option>
      </select>
    </label>
    <p class="example">{{ sample.text }}</p>
    <div aria-live="polite">
      <template v-if="result">
        <div class="flex justify-between gap-2">
          <b>{{ result.merchant }}</b
          ><b>{{ store.money(Math.abs(result.amount)) }}</b>
        </div>
        <p>{{ result.method }} · {{ result.category || 'Categoría por elegir' }}</p>
        <p v-if="result.date">
          {{ result.date.split('-').reverse().join('/') }} · {{ result.purchaseTime }}
        </p>
        <p v-else>Se pedirá la fecha antes de confirmar.</p>
      </template>
      <p v-else>El lector no reconoció el ejemplo.</p>
    </div>
  </details>
</template>
<style scoped>
.connection {
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--wash);
}
p,
label {
  display: block;
  font-size: 14px;
  line-height: 1.5;
  margin-top: 6px;
}
summary {
  cursor: pointer;
}
summary::before {
  content: '+';
  font-size: 18px;
}
details[open] summary::before {
  content: '−';
}
select {
  min-width: 0;
  font-size: 16px;
  text-overflow: ellipsis;
}
.example {
  border-left: 3px solid var(--accent);
  padding: 0 12px;
  margin: 14px 0;
  color: var(--muted);
}
</style>
