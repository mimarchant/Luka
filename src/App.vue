<script setup lang="ts">
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChartPie,
  LayoutDashboard,
  ArrowRightLeft,
  Moon,
  Sun,
  Eye,
  EyeOff,
} from '@lucide/vue'
import { useLedger } from './store'
import { months } from './demo'
import Balance from './components/Balance.vue'
import Breakdown from './components/Breakdown.vue'
import Movements from './components/Movements.vue'

const store = useLedger()
const tabs = [
  ['Resumen', LayoutDashboard],
  ['Movimientos', ArrowRightLeft],
  ['Categorías', ChartPie],
] as const
</script>

<template>
  <div class="shell" :class="{ dark: store.dark }">
    <header>
      <div class="wrap flex items-center justify-between">
        <button
          class="brand flex items-center gap-2"
          aria-label="Luka, ir al resumen"
          @click="store.navigate('Resumen')"
        >
          <img src="/luka.svg" alt="" width="36" height="36" />Luka
        </button>
        <nav class="flex items-center justify-center" aria-label="Principal">
          <button
            v-for="[label, icon] in tabs"
            :key="label"
            :aria-current="store.page === label ? 'page' : undefined"
            @click="store.navigate(label)"
          >
            <component :is="icon" :size="19" />{{ label }}
          </button>
        </nav>
        <div class="flex items-center gap-2">
          <span class="demo">Datos de prueba</span>
          <button
            class="icon"
            :aria-label="store.hidden ? 'Mostrar montos' : 'Ocultar montos'"
            @click="store.hidden = !store.hidden"
          >
            <component :is="store.hidden ? EyeOff : Eye" :size="19" />
          </button>
          <button
            class="icon"
            :aria-label="store.dark ? 'Modo claro' : 'Modo oscuro'"
            @click="store.dark = !store.dark"
          >
            <component :is="store.dark ? Sun : Moon" :size="19" />
          </button>
        </div>
      </div>
    </header>

    <main class="wrap">
      <div class="heading flex items-center justify-between gap-2 flex-wrap">
        <h1>{{ store.page }}</h1>
        <div class="period flex items-center">
          <button aria-label="Mes anterior" :disabled="store.month === 0" @click="store.month--">
            <ChevronLeft :size="17" />
          </button>
          <span class="flex gap-2 items-center justify-center" aria-live="polite"
            ><CalendarDays :size="16" />{{ months[store.month] }}</span
          >
          <button
            aria-label="Mes siguiente"
            :disabled="store.month === months.length - 1"
            @click="store.month++"
          >
            <ChevronRight :size="17" />
          </button>
        </div>
      </div>
      <p v-if="store.storageError" role="alert">
        Los cambios solo se mantendrán hasta que recargues la página.
      </p>
      <div v-if="store.page === 'Resumen'" class="dashboard">
        <Balance />
        <Breakdown />
        <Movements compact />
      </div>
      <Movements v-else-if="store.page === 'Movimientos'" />
      <Breakdown v-else expanded />
    </main>
  </div>
</template>
