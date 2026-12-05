import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import AppShellView from '@/features/shell/views/AppShellView.vue'
import OrderIntakePlaceholderView from '@/features/order-intake/views/OrderIntakePlaceholderView.vue'
import SettingsView from '@/features/settings/views/SettingsView.vue'

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({
    history,
    routes: [
      {
        path: '/',
        component: AppShellView,
        redirect: '/addons/order-intake',
        children: [
          {
            path: 'addons/order-intake',
            name: 'order-intake',
            component: OrderIntakePlaceholderView,
          },
          {
            path: 'settings',
            name: 'settings',
            component: SettingsView,
          },
        ],
      },
      {
        path: '/:pathMatch(.*)*',
        redirect: '/addons/order-intake',
      },
    ],
  })
}
