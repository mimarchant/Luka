<script setup lang="ts">
import { ReceiptText, ChartPie } from '@lucide/vue'
import { useLedger } from '../store'
const store = useLedger()

// Contour lines for the card background. These are decorative, not a time series.
const waves = Array.from(
  { length: 43 },
  (_, i) =>
    'M 0 ' +
    (198 + i * 2) +
    ' C 180 ' +
    (280 - i * 5) +
    ' 280 ' +
    (12 + i * 4) +
    ' 404 ' +
    (88 + i * 2.8) +
    ' S 560 ' +
    (220 - i * 6) +
    ' 740 ' +
    (-86 + i * 4),
)
</script>
<template>
  <section class="balance flex flex-col justify-between" aria-label="Gastos del mes">
    <svg class="waves" viewBox="0 0 700 245" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="gradient">
          <stop offset="0.22" stop-color="#62fadc" stop-opacity="0" />
          <stop offset="0.7" stop-color="#62fadc" stop-opacity=".34" />
          <stop offset="1" stop-color="#b2fbb8" stop-opacity=".88" />
        </linearGradient>
      </defs>
      <path v-for="d in waves" :key="d" :d="d" fill="none" stroke="url(#gradient)" stroke-width=".85" />
    </svg>
    <div class="relative">
      <div class="flex items-center gap-3">Gastos del mes <span class="currency">CLP</span></div>
      <strong class="block">{{ store.money(store.totals.spend) }}</strong>
      <div v-if="store.totals.expenses < 0" class="text-xs">
        Devoluciones a favor por {{ store.money(-store.totals.expenses) }}
      </div>
    </div>
    <div class="flex relative">
      <div class="stat">
        <span><ReceiptText :size="18" /></span>
        <div>
          Gastos<b>{{ store.totals.count }}</b>
        </div>
      </div>
      <div class="stat">
        <span><ChartPie :size="18" /></span>
        <div>
          Categoría principal<b>{{ store.totals.leading?.name ?? 'Sin gastos' }}</b>
        </div>
      </div>
    </div>
  </section>
</template>
