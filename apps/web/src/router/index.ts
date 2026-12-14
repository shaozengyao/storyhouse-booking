import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import StoreLayout from '@/layouts/StoreLayout.vue';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    summary?: string;
    prd?: string;
    public?: boolean;
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { title: '登录', public: true },
    },
    {
      path: '/',
      component: StoreLayout,
      redirect: { name: 'dashboard' },
      children: [
        {
          path: 'dashboard',
          name: 'dashboard',
          component: () => import('@/views/DashboardView.vue'),
          meta: { title: '工作台' },
        },
        {
          path: 'schedule',
          name: 'schedule',
          component: () => import('@/views/PlaceholderView.vue'),
          meta: {
            title: '排期看板',
            summary: '房间 × 时间轴场次视图，支持建场、冲突提示与场次抽屉。',
            prd: 'S-02',
          },
        },
        {
          path: 'orders',
          name: 'orders',
          component: () => import('@/views/PlaceholderView.vue'),
          meta: {
            title: '订单与拼场',
            summary: '订单池、拼场进度、核销、改签与退款操作。',
            prd: 'S-04',
          },
        },
        {
          path: 'dispatch',
          name: 'dispatch',
          component: () => import('@/views/PlaceholderView.vue'),
          meta: {
            title: 'NPC 派单',
            summary: '待派任务、候选人与接单确认状态。',
            prd: 'S-05',
          },
        },
        {
          path: 'checklist',
          name: 'checklist',
          component: () => import('@/views/PlaceholderView.vue'),
          meta: {
            title: '现场检查',
            summary: '开场 / 复位检查清单与留痕，必检项守卫开场。',
            prd: 'S-06',
          },
        },
        {
          path: 'reports',
          name: 'reports',
          component: () => import('@/views/PlaceholderView.vue'),
          meta: {
            title: '数据看板',
            summary: '上座率、空场率、拼场成功率与主题排行。',
            prd: 'S-07',
          },
        },
        {
          path: 'settings',
          name: 'settings',
          component: () => import('@/views/PlaceholderView.vue'),
          meta: {
            title: '基础配置',
            summary: '主题、场地、人员与规则配置。',
            prd: 'S-08',
          },
        },
      ],
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@/views/NotFoundView.vue'),
      meta: { title: '页面不存在', public: true },
    },
  ],
});

router.beforeEach(async (to) => {
  document.title = to.meta.title ? `${to.meta.title} · StoryHouse` : 'StoryHouse · 门店协作';

  const auth = useAuthStore();

  if (to.meta.public) {
    if (to.name === 'login' && auth.isLoggedIn) {
      return { name: 'dashboard' };
    }
    return true;
  }

  if (!auth.isLoggedIn) {
    return { name: 'login', query: { redirect: to.fullPath } };
  }

  if (!auth.user) {
    try {
      await auth.fetchMe();
    } catch {
      auth.logout();
      return { name: 'login', query: { redirect: to.fullPath } };
    }
  }

  return true;
});

export default router;
