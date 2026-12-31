import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';

// Lightweight shell route markers: App.vue orchestrates the persistent sidebar + active workspace
const EmptyRouteView = { render: () => null };

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'chat-home',
    component: EmptyRouteView,
  },
  {
    path: '/chat/:id',
    name: 'chat',
    component: EmptyRouteView,
  },
  {
    path: '/skills',
    name: 'skills',
    component: EmptyRouteView,
  },
  {
    path: '/connectors',
    name: 'connectors',
    component: EmptyRouteView,
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/',
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

export default router;
