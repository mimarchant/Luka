import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './style.css'

createApp(App).use(createPinia()).mount('#app')

if (import.meta.env.MODE === 'production' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    console.warn('No se pudo activar el modo sin conexión.')
  })
}

if (import.meta.env.MODE === 'private') {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload()
  })
}
