import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import StoreLayout from '@/layouts/StoreLayout.vue';
import MobileLayout from '@/layouts/MobileLayout.vue';
import FieldShell from '@/layouts/FieldShell.vue';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    summary?: string;
    prd?: string;
    public?: boolean;
    mobile?: boolean;
    multiShop?: boolean;
    /** B2-3 周报等按角色可见的页面 */
    roles?: string[];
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
          path: 'multi-shop',
          name: 'multi-shop',
          component: () => import('@/views/MultiShopView.vue'),
          meta: { title: '多店总览', summary: '跨店只读汇总', prd: 'PS-37', multiShop: true },
        },
        {
          path: 'schedule',
          name: 'schedule',
          component: () => import('@/views/ScheduleView.vue'),
          meta: { title: '排期看板', summary: '房间 × 时间轴场次视图', prd: 'S-02' },
        },
        {
          path: 'orders',
          name: 'orders',
          component: () => import('@/views/OrdersView.vue'),
          meta: { title: '订单与拼场', summary: '订单池、拼场进度与核销', prd: 'S-04' },
        },
        {
          path: 'dispatch',
          name: 'dispatch',
          component: () => import('@/views/DispatchView.vue'),
          meta: { title: 'NPC 派单', summary: '待派任务、候选人与接单确认', prd: 'S-05' },
        },
        {
          path: 'staff-code',
          name: 'staff-code',
          component: () => import('@/views/StaffCodeView.vue'),
          meta: {
            title: '员工打卡码',
            summary: '按日轮换的员工打卡二维码',
            prd: 'AC-13',
            roles: ['SHOP_MANAGER'],
          },
        },
        {
          path: 'checklist',
          name: 'checklist',
          component: () => import('@/views/ChecklistView.vue'),
          meta: { title: '现场检查', summary: '开场 / 复位检查与留痕', prd: 'S-06' },
        },
        {
          path: 'reports',
          name: 'reports',
          component: () => import('@/views/ReportsView.vue'),
          meta: { title: '数据看板', summary: '上座率、空场率与拼场成功率', prd: 'S-07' },
        },
        {
          path: 'weekly',
          name: 'weekly',
          component: () => import('@/views/WeeklyReportView.vue'),
          meta: {
            title: '经营周报',
            summary: '本周经营数据与下周待办',
            prd: 'PS-31',
            roles: ['SHOP_MANAGER', 'FINANCE'],
          },
        },
        {
          path: 'settings',
          name: 'settings',
          component: () => import('@/views/SettingsView.vue'),
          meta: { title: '基础配置', summary: '主题、场地、人员与规则', prd: 'S-08' },
        },
      ],
    },
    {
      path: '/field',
      component: FieldShell,
      children: [
        {
          path: '',
          name: 'field',
          component: () => import('@/views/field/FieldView.vue'),
          meta: { title: '现场模式' },
        },
      ],
    },
    {
      path: '/m',
      component: MobileLayout,
      children: [
        {
          path: '',
          name: 'm-home',
          component: () => import('@/views/mobile/MobileHomeView.vue'),
          meta: { title: '玩家端', mobile: true },
        },
        {
          path: 'themes/:themeId',
          name: 'm-theme',
          component: () => import('@/views/mobile/ThemeDetailView.vue'),
          meta: { title: '主题详情', mobile: true },
        },
        {
          path: 'themes/:themeId/slots',
          name: 'm-slots',
          component: () => import('@/views/mobile/SlotSelectView.vue'),
          meta: { title: '选择场次', mobile: true },
        },
        {
          path: 'order/confirm',
          name: 'm-confirm',
          component: () => import('@/views/mobile/OrderConfirmView.vue'),
          meta: { title: '确认订单', mobile: true },
        },
        {
          path: 'orders',
          name: 'm-orders',
          component: () => import('@/views/mobile/MyOrdersView.vue'),
          meta: { title: '我的订单', mobile: true },
        },
        {
          path: 'orders/:orderId',
          name: 'm-order',
          component: () => import('@/views/mobile/PlayerOrderView.vue'),
          meta: { title: '订单详情', mobile: true },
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
      return { name: auth.isPlayer ? 'm-home' : 'dashboard' };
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

  if (auth.isPlayer && !to.meta.mobile) {
    return { name: 'm-home' };
  }

  if (to.meta.roles) {
    const roles = to.meta.roles;
    if (!auth.user?.roles.some((role) => roles.includes(role))) {
      return { name: 'dashboard' };
    }
  }

  if (to.meta.multiShop) {
    const allowed = Boolean(
      auth.user &&
        (auth.user.shopIds.length > 1 || auth.user.roles.includes('REGIONAL_OPS')),
    );
    if (!allowed) {
      return { name: 'dashboard' };
    }
  }

  return true;
});

export default router;
