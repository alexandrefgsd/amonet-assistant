import { createRouter, createWebHistory } from 'vue-router';
import { getStoredToken } from '../services/api';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('../views/LoginView.vue'),
      meta: { public: true },
    },
    {
      path: '/',
      name: 'overview',
      component: () => import('../views/OverviewView.vue'),
    },
    {
      path: '/tax-analysis',
      name: 'tax-analysis',
      component: () => import('../views/TaxAnalysisView.vue'),
    },
    {
      path: '/suppliers',
      name: 'suppliers',
      component: () => import('../views/SuppliersView.vue'),
    },
    {
      path: '/sentinel',
      name: 'sentinel',
      component: () => import('../views/SentinelView.vue'),
    },
    {
      path: '/ixc-audit',
      name: 'ixc-audit',
      component: () => import('../views/IxcTaxAuditView.vue'),
    },
    {
      path: '/tax-radar',
      name: 'tax-radar',
      component: () => import('../views/TaxRadarView.vue'),
    },
    {
      path: '/labor-efficiency',
      name: 'labor-efficiency',
      component: () => import('../views/LaborEfficiencyView.vue'),
    },
    {
      path: '/tenders',
      name: 'tenders',
      component: () => import('../views/TendersView.vue'),
    },
    {
      path: '/companies',
      name: 'companies',
      component: () => import('../views/CompanyProfileView.vue'),
    },
    {
      path: '/system',
      name: 'system',
      component: () => import('../views/SystemView.vue'),
    },
  ],
});

router.beforeEach((to) => {
  const isAuthed = Boolean(getStoredToken());
  if (!to.meta.public && !isAuthed) {
    return { name: 'login' };
  }
  if (to.name === 'login' && isAuthed) {
    return { name: 'overview' };
  }
});

export default router;
