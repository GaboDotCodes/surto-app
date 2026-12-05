import { VueQueryPlugin } from '@tanstack/vue-query'
import { createApp } from 'vue'
import App from './App.vue'
import './assets/main.css'
import { createAppRouter } from './router'

const app = createApp(App)

app.use(createAppRouter())
app.use(VueQueryPlugin)

app.mount('#app')
