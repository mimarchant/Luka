<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUpRight, ChevronRight } from '@lucide/vue'
import { useLedger } from '../store'
import { categories } from '../ledger'
defineProps<{ expanded?: boolean }>()
const store = useLedger()
const active = computed(() => store.totals.breakdown.filter((item) => item.count > 0))
const segments = computed(() => {
  let offset = 0
  const nonempty = store.totals.breakdown.filter((item) => item.share > 0)
  return nonempty.map(({ name, share }) => {
    const start = offset
    const width = share * 100
    offset += width
    const gap = nonempty.length === 1 ? 0 : Math.min(0.85, width / 2)
    return { name, start: start + gap / 2, length: width - gap }
  })
})
</script>
<template>
  <section class="panel breakdown" :class="{ expanded }">
    <div class="flex items-center justify-between">
      <h2>Gastos por categoría</h2>
      <button
        v-if="!expanded"
        aria-label="Ver todas las categorías"
        class="icon"
        @click="store.navigate('Categorías')"
      >
        <ArrowUpRight :size="19" />
      </button>
    </div>
    <p v-if="!active.length" class="py-6 muted">Aquí verás cuánto gastas en cada categoría.</p>
    <div v-else class="distribution">
      <div class="donut">
        <svg aria-hidden="true" viewBox="0 0 120 120">
          <circle
            v-for="arc in segments"
            :key="arc.name"
            cx="60"
            cy="60"
            r="52"
            pathLength="100"
            :stroke="categories[arc.name]"
            stroke-width="14"
            fill="none"
            :stroke-dasharray="arc.length + ' 100'"
            :stroke-dashoffset="-arc.start"
          />
        </svg>
        <span
          >Gastos netos<b>{{ store.money(store.totals.spend) }}</b></span
        >
      </div>
      <div class="legend">
        <button
          v-for="item in active"
          :key="item.name"
          @click="store.navigate('Movimientos', item.name)"
        >
          <i :style="{ background: categories[item.name] }"></i>
          <span class="name"
            >{{ item.name
            }}<small v-if="expanded"
              >{{ item.count }} {{ item.count === 1 ? 'movimiento' : 'movimientos' }}</small
            ></span
          >
          <span class="percent">{{ Math.round(item.share * 100) }}%</span>
          <b
            >{{ item.total < 0 && !store.hidden ? '+' : ''
            }}{{ store.money(Math.abs(item.total)) }}</b
          >
          <span class="track" aria-hidden="true">
            <span
              :style="{ width: item.share * 100 + '%', background: categories[item.name] }"
            ></span>
          </span>
          <ChevronRight v-if="expanded" :size="16" />
        </button>
      </div>
    </div>
    <small v-if="store.totals.breakdown.some((item) => item.total < 0)"
      >El signo + indica devoluciones a favor. Los porcentajes consideran solo categorías con gasto
      neto positivo.</small
    >
  </section>
</template>
