<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  Calendar,
  Cellphone,
  Checked,
  Coin,
  DataBoard,
  DataLine,
  Document,
  Download,
  Iphone,
  Money,
  RefreshLeft,
  Setting,
  Shop,
  SwitchButton,
  Tickets,
  TrendCharts,
  UserFilled,
  Wallet,
  Warning,
} from '@element-plus/icons-vue';
import CashierDrawer from '@/components/CashierDrawer.vue';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import { ROLE_LABELS } from '@/types/api';
import { openCashier } from '@/utils/cashier';
import { isDesktopOnlyRoute, narrowNoticeText } from '@/utils/desktop-only';
import { DEMO_MODE } from '@/utils/features';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const shopStore = useShopStore();

const narrow = ref(false);
let query: MediaQueryList | null = null;
let narrowTimer: number | null = null;

function syncNarrow(event: MediaQueryListEvent | MediaQueryList): void {
  narrow.value = event.matches;
  if (narrowTimer !== null) {
    window.clearTimeout(narrowTimer);
    narrowTimer = null;
  }
  if (event.matches) {
    // B3-2：导出中心/审计查询在手机宽度停留并由页面提示“请用桌面端”，不跳现场模式
    if (isDesktopOnlyRoute(route.name)) {
      return;
    }
    narrowTimer = window.setTimeout(() => {
      void router.replace({ name: 'field' });
    }, 1500);
  }
}

onMounted(() => {
  void shopStore.ensureLoaded();
  query = window.matchMedia('(max-width: 767px)');
  syncNarrow(query);
  query.addEventListener('change', syncNarrow);
});

onBeforeUnmount(() => {
  query?.removeEventListener('change', syncNarrow);
  if (narrowTimer !== null) {
    window.clearTimeout(narrowTimer);
  }
});

function openField(): void {
  void router.push({ name: 'field' });
}

const navItems = [
  { name: 'dashboard', label: '今日', icon: DataBoard },
  { name: 'multi-shop', label: '多店', icon: Shop, multiShop: true },
  { name: 'schedule', label: '排期', icon: Calendar },
  { name: 'orders', label: '订单', icon: Tickets },
  { name: 'refunds', label: '退款', icon: Money, roles: ['SHOP_MANAGER', 'FINANCE'] },
  { name: 'dispatch', label: '派单', icon: UserFilled },
  { name: 'npc-gap', label: '缺口', icon: Warning, roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
  { name: 'staff-code', label: '打卡码', icon: Iphone, roles: ['SHOP_MANAGER'] },
  { name: 'checklist', label: '现场', icon: Checked },
  { name: 'reports', label: '数据', icon: TrendCharts },
  {
    name: 'reconciliation',
    label: '对账',
    icon: Coin,
    roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'],
  },
  { name: 'weekly', label: '周报', icon: DataLine, roles: ['SHOP_MANAGER', 'FINANCE'] },
  { name: 'exports', label: '导出', icon: Download, roles: ['SHOP_MANAGER', 'FINANCE'], desktopOnly: true },
  {
    name: 'audit-logs',
    label: '审计',
    icon: Document,
    roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'],
    desktopOnly: true,
  },
  { name: 'settings', label: '设置', icon: Setting },
] as const;

const canMultiShop = computed(() => {
  const user = auth.user;
  return Boolean(
    user && (user.shopIds.length > 1 || user.roles.includes('REGIONAL_OPS')),
  );
});

const visibleNavItems = computed(() =>
  navItems.filter((item) => {
    if ('multiShop' in item && !canMultiShop.value) {
      return false;
    }
    if ('roles' in item) {
      const allowed: readonly string[] = item.roles;
      return auth.user?.roles.some((role) => allowed.includes(role)) ?? false;
    }
    return true;
  }),
);

const miniPreviewUrl = import.meta.env.VITE_MINI_PREVIEW_URL || 'http://localhost:5174';

/** C-01 收银台：店长/前台常驻入口 */
const canCashier = computed(() =>
  auth.user?.roles.some((role) => ['SHOP_MANAGER', 'FRONT_DESK'].includes(role)) ?? false,
);

const activeName = computed(() => route.name);
/** B3-2：窄屏提示文案随页面变化（桌面端专页不提示“正在切换”） */
const narrowNotice = computed(() => narrowNoticeText(route.name));
const roleLabel = computed(
  () => auth.user?.roles.map((role) => ROLE_LABELS[role]).join(' / ') ?? '未登录',
);

function handleLogout(): void {
  auth.logout();
  ElMessage.success('已退出登录');
  void router.replace({ name: 'login' });
}
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <router-link :to="{ name: 'dashboard' }" class="brand">
        <span class="logo">S</span>
        <span>StoryHouse</span>
        <span v-if="DEMO_MODE" class="badge">V2.0</span>
      </router-link>
      <span class="shop">
        {{ shopStore.activeShop?.name ?? '门店加载中' }}
        <template v-if="shopStore.activeShop"> · {{ shopStore.activeShop.city }}</template>
      </span>
      <div class="spacer" />
      <el-button v-if="canCashier" size="small" type="primary" plain class="field-entry" @click="openCashier()">
        <el-icon><Wallet /></el-icon>
        收银台
      </el-button>
      <el-button size="small" plain class="field-entry" @click="openField">
        <el-icon><Cellphone /></el-icon>
        现场模式
      </el-button>
      <a
        v-if="DEMO_MODE"
        :href="miniPreviewUrl"
        target="_blank"
        rel="noreferrer"
        class="player-link"
      >
        玩家端小程序预览
      </a>
      <div class="user">
        <span class="avatar">{{ auth.user?.name?.slice(0, 1) ?? '访' }}</span>
        <span class="user-meta">
          <span class="user-name">{{ auth.user?.name ?? '未登录' }}</span>
          <span class="user-role">{{ roleLabel }}</span>
        </span>
      </div>
      <el-button text size="small" class="logout" @click="handleLogout">
        <el-icon><SwitchButton /></el-icon>
        退出
      </el-button>
    </header>

    <div v-if="narrow" class="narrow-notice">
      {{ narrowNotice }}
    </div>

    <div class="body">
      <aside class="sidebar">
        <div class="side-label">门店运营</div>
        <nav class="nav">
          <router-link
            v-for="item in visibleNavItems"
            :key="item.name"
            :to="{ name: item.name }"
            class="nav-item"
            :class="{ on: activeName === item.name, 'nav-item--desktop': 'desktopOnly' in item && item.desktopOnly }"
          >
            <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
            <span>{{ item.label }}</span>
          </router-link>
        </nav>
        <div v-if="DEMO_MODE" class="side-foot">
          <el-icon><RefreshLeft /></el-icon>
          本地 MySQL 8 · 测试数据
        </div>
      </aside>

      <main class="main">
        <router-view />
      </main>
    </div>

    <CashierDrawer v-if="canCashier" />
  </div>
</template>

<style scoped>
.shell {
  min-height: 100%;
  background: var(--bg);
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 14px;
  height: 52px;
  padding: 0 16px;
  background: var(--panel);
  border-bottom: 1px solid var(--line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--ink);
  font-weight: 700;
  letter-spacing: 0.2px;
}

.logo {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: linear-gradient(135deg, var(--brand), var(--brand-2));
  color: var(--on-brand);
  font-size: 12px;
  font-weight: 800;
}

.badge {
  padding: 2px 7px;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11px;
  font-weight: 500;
}

.shop {
  padding-left: 12px;
  border-left: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}

.spacer {
  flex: 1;
}

.user {
  display: flex;
  align-items: center;
  gap: 7px;
}

.avatar {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--brand-tint);
  color: var(--brand);
  font-size: 11px;
  font-weight: 700;
}

.user-meta {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}

.user-name {
  font-size: 12px;
  color: var(--ink);
}

.user-role {
  font-size: 10px;
  color: var(--muted);
}

.player-link {
  padding: 3px 9px;
  border: 1px solid var(--brand-line);
  border-radius: 99px;
  background: var(--brand-tint);
  color: var(--brand);
  font-size: 11px;
  font-weight: 600;
}

.logout {
  color: var(--muted);
}

.field-entry {
  height: 28px;
}

.narrow-notice {
  display: flex;
  align-items: center;
  height: 44px;
  padding: 0 16px;
  background: var(--amber-tint);
  border-bottom: 1px solid var(--amber-line);
  color: var(--amber);
  font-size: 12px;
}

.body {
  display: flex;
  min-height: calc(100vh - 52px);
}

.sidebar {
  position: sticky;
  top: 52px;
  flex-shrink: 0;
  width: 200px;
  height: calc(100vh - 52px);
  padding: 12px 9px;
  overflow: auto;
  background: var(--panel-2);
  border-right: 1px solid var(--line);
}

.side-label {
  padding: 9px 10px 5px;
  color: var(--faint);
  font-size: 10px;
  letter-spacing: 1.2px;
  text-transform: uppercase;
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  color: var(--ink-2);
  font-size: 12.5px;
}

.nav-item:hover {
  background: var(--panel);
  border-color: var(--line);
}

.nav-item.on {
  background: var(--brand-tint);
  border-color: var(--brand-line);
  color: var(--brand);
  font-weight: 600;
}

.nav-icon {
  font-size: 15px;
}

.side-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  padding: 8px 10px;
  border-top: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 11px;
}

.main {
  flex: 1;
  min-width: 0;
  padding: 16px 18px 40px;
}

@media (max-width: 900px) {
  .shop {
    display: none;
  }

  .body {
    flex-direction: column;
  }

  .sidebar {
    position: static;
    width: 100%;
    height: auto;
    padding: 8px;
    border-right: none;
    border-bottom: 1px solid var(--line);
  }

  .side-label,
  .side-foot {
    display: none;
  }

  .nav {
    flex-direction: row;
    gap: 4px;
    overflow-x: auto;
  }

  .nav-item {
    flex-shrink: 0;
    padding: 6px 10px;
  }

  .main {
    padding: 12px 12px 32px;
  }
}

/* B3-2：320/375 不出现导出/审计入口（页面内另给“请用桌面端”提示） */
@media (max-width: 767px) {
  .shell {
    overflow-x: hidden;
  }

  .topbar {
    flex-wrap: wrap;
    height: auto;
    min-height: 52px;
    padding: 6px 10px;
    gap: 8px;
  }

  .topbar .spacer,
  .topbar .field-entry {
    display: none;
  }

  .topbar .user {
    margin-left: auto;
  }

  .user-role {
    display: none;
  }

  .narrow-notice {
    height: auto;
    min-height: 36px;
    padding: 6px 12px;
    line-height: 1.5;
  }

  .nav-item--desktop {
    display: none;
  }
}
</style>
