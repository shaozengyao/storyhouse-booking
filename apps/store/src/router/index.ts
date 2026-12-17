import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { usePlatformAuthStore } from '@/stores/platform-auth';
import StoreLayout from '@/layouts/StoreLayout.vue';
import MobileLayout from '@/layouts/MobileLayout.vue';
import FieldShell from '@/layouts/FieldShell.vue';
import OpsLayout from '@/layouts/OpsLayout.vue';
import PlatformLayout from '@/layouts/PlatformLayout.vue';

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
    /** B3-1 平台运营端路由 */
    platform?: boolean;
    /** 平台权限码；缺失时由权限守卫跳 /platform/403 */
    platformPermission?: string;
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
          path: 'refunds',
          name: 'refunds',
          component: () => import('@/views/RefundQueueView.vue'),
          meta: {
            title: '退款队列',
            summary: '待审批、处理中、失败与滞留退款',
            prd: 'PS-41',
            roles: ['SHOP_MANAGER', 'FINANCE'],
          },
        },
        {
          path: 'dispatch',
          name: 'dispatch',
          component: () => import('@/views/DispatchView.vue'),
          meta: { title: 'NPC 派单', summary: '待派任务、候选人与接单确认', prd: 'S-05' },
        },
        {
          path: 'npc-gap',
          name: 'npc-gap',
          component: () => import('@/views/NpcGapView.vue'),
          meta: {
            title: 'NPC 缺口',
            summary: '按场次/角色的缺口、本店替补池与出勤信用',
            prd: 'B2.5 ⑤',
            roles: ['SHOP_MANAGER', 'FRONT_DESK'],
          },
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
          path: 'reconciliation',
          name: 'reconciliation',
          component: () => import('@/views/ReconciliationView.vue'),
          meta: {
            title: '对账',
            summary: '实收口径、日终对账与支付/退款流水',
            prd: 'PS-02b',
            roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'],
          },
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
          path: 'exports',
          name: 'exports',
          component: () => import('@/views/ExportsView.vue'),
          meta: {
            title: '导出中心',
            summary: '订单/退款/加购/员工任务 CSV 导出',
            prd: 'PS-21',
            roles: ['SHOP_MANAGER', 'FINANCE'],
          },
        },
        {
          path: 'audit-logs',
          name: 'audit-logs',
          component: () => import('@/views/AuditLogsView.vue'),
          meta: {
            title: '审计查询',
            summary: '时间/门店/人/对象/动作/结果筛选',
            prd: 'PS-28',
            roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'],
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
      path: '/ops',
      component: OpsLayout,
      redirect: { name: 'ops-reviews' },
      meta: { roles: ['REGIONAL_OPS'] },
      children: [
        {
          path: 'reviews',
          name: 'ops-reviews',
          component: () => import('@/views/ops/OpsReviewListView.vue'),
          meta: { title: '主题审核', summary: '待审队列、风险与等待时长', prd: 'PO-05' },
        },
        {
          path: 'reviews/:reviewId',
          name: 'ops-review-detail',
          component: () => import('@/views/ops/OpsReviewDetailView.vue'),
          meta: { title: '审核详情', summary: '快照、AI-08 命中与审核结论', prd: 'PO-05-D' },
        },
      ],
    },
    {
      path: '/platform/login',
      name: 'platform-login',
      component: () => import('@/views/platform/PlatformLoginView.vue'),
      meta: { title: '平台登录', public: true, platform: true },
    },
    {
      path: '/platform',
      component: PlatformLayout,
      meta: { title: '平台运营', platform: true },
      children: [
        {
          path: '',
          name: 'platform-overview',
          component: () => import('@/views/platform/PlatformOverviewView.vue'),
          meta: { title: '运营概览', platform: true },
        },
        {
          path: 'onboard',
          name: 'platform-onboard',
          component: () => import('@/views/platform/PlatformOnboardView.vue'),
          meta: {
            title: '门店开户',
            platform: true,
            platformPermission: 'ops.tenant.manage',
          },
        },
        {
          path: 'onboard/:shopId',
          name: 'platform-onboard-detail',
          component: () => import('@/views/platform/PlatformOnboardDetailView.vue'),
          meta: {
            title: '开户复核',
            platform: true,
            platformPermission: 'ops.tenant.manage',
          },
        },
        {
          path: 'inspections',
          name: 'platform-inspections',
          component: () => import('@/views/platform/PlatformInspectionView.vue'),
          meta: {
            title: '门店巡检',
            platform: true,
            platformPermission: 'ops.shop.inspect',
          },
        },
        {
          path: 'tickets',
          name: 'platform-tickets',
          component: () => import('@/views/platform/PlatformTicketListView.vue'),
          meta: {
            title: '工单处理',
            platform: true,
            platformPermission: 'ops.ticket.handle',
          },
        },
        {
          path: 'tickets/:ticketId',
          name: 'platform-ticket-detail',
          component: () => import('@/views/platform/PlatformTicketDetailView.vue'),
          meta: {
            title: '工单详情',
            platform: true,
            platformPermission: 'ops.ticket.handle',
          },
        },
        {
          path: 'reviews',
          name: 'platform-reviews',
          component: () => import('@/views/ops/OpsReviewListView.vue'),
          meta: {
            title: '主题审核',
            platform: true,
            platformPermission: 'ops.theme.review',
          },
        },
        {
          path: 'reviews/:reviewId',
          name: 'platform-review-detail',
          component: () => import('@/views/ops/OpsReviewDetailView.vue'),
          meta: {
            title: '审核详情',
            platform: true,
            platformPermission: 'ops.theme.review',
          },
        },
        {
          path: 'config/templates',
          name: 'platform-templates',
          component: () => import('@/views/platform/PlatformTemplateView.vue'),
          meta: {
            title: '消息模板',
            platform: true,
            platformPermission: 'ops.template.manage',
          },
        },
        {
          path: 'config/banners',
          name: 'platform-banners',
          component: () => import('@/views/platform/PlatformBannerView.vue'),
          meta: {
            title: '运营位',
            platform: true,
            platformPermission: 'ops.banner.manage',
          },
        },
        {
          path: 'config/accounts',
          name: 'platform-accounts',
          component: () => import('@/views/platform/PlatformAccountView.vue'),
          meta: {
            title: '平台账号',
            platform: true,
            platformPermission: 'ops.user.manage',
          },
        },
        {
          path: '403',
          name: 'platform-forbidden',
          component: () => import('@/views/platform/PlatformForbiddenView.vue'),
          meta: { title: '无权限', platform: true },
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
  const platformAuth = usePlatformAuthStore();

  // 平台运营端：独立会话与独立令牌，不和门店/玩家登录混用
  if (to.path === '/platform' || to.path.startsWith('/platform/')) {
    if (to.name === 'platform-login') {
      return platformAuth.isLoggedIn ? { name: 'platform-overview' } : true;
    }

    if (!platformAuth.isLoggedIn) {
      return { name: 'platform-login', query: { redirect: to.fullPath } };
    }

    if (!platformAuth.user) {
      try {
        await platformAuth.fetchMe();
      } catch {
        platformAuth.clearSession();
        return { name: 'platform-login', query: { redirect: to.fullPath } };
      }
    }

    if (to.meta.platformPermission && !platformAuth.hasPermission(to.meta.platformPermission)) {
      return { name: 'platform-forbidden', query: { from: to.fullPath } };
    }

    return true;
  }

  if (to.meta.public) {
    if (to.name === 'login' && auth.isLoggedIn) {
      if (auth.isPlayer) {
        return { name: 'm-home' };
      }
      const user = auth.user;
      if (user && user.roles.length === 1 && user.roles[0] === 'REGIONAL_OPS') {
        return { name: 'ops-reviews' };
      }
      return { name: 'dashboard' };
    }
    return true;
  }

  if (!auth.isLoggedIn) {
    // 只有平台会话时不允许进入门店端页面（反向隔离）
    if (platformAuth.isLoggedIn) {
      return { name: 'platform-overview' };
    }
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

  const opsOnly =
    auth.user?.roles.length === 1 && auth.user.roles[0] === 'REGIONAL_OPS';
  if (opsOnly && !to.path.startsWith('/ops')) {
    return { name: 'ops-reviews' };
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
