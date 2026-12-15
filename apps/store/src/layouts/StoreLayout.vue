<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  Calendar,
  Checked,
  DataBoard,
  RefreshLeft,
  Setting,
  SwitchButton,
  Tickets,
  TrendCharts,
  UserFilled,
} from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import { ROLE_LABELS } from '@/types/api';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const shopStore = useShopStore();

onMounted(() => {
  void shopStore.ensureLoaded();
});

const navItems = [
  { name: 'dashboard', label: '今日', icon: DataBoard },
  { name: 'schedule', label: '排期', icon: Calendar },
  { name: 'orders', label: '订单', icon: Tickets },
  { name: 'dispatch', label: '派单', icon: UserFilled },
  { name: 'checklist', label: '现场', icon: Checked },
  { name: 'reports', label: '数据', icon: TrendCharts },
  { name: 'settings', label: '设置', icon: Setting },
] as const;

const miniPreviewUrl = import.meta.env.VITE_MINI_PREVIEW_URL || 'http://localhost:5174';

const activeName = computed(() => route.name);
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
        <span class="badge">V2.0</span>
      </router-link>
      <span class="shop">
        {{ shopStore.activeShop?.name ?? '门店加载中' }}
        <template v-if="shopStore.activeShop"> · {{ shopStore.activeShop.city }}</template>
      </span>
      <div class="spacer" />
      <a :href="miniPreviewUrl" target="_blank" rel="noreferrer" class="player-link">玩家端小程序预览</a>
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

    <div class="body">
      <aside class="sidebar">
        <div class="side-label">门店运营</div>
        <nav class="nav">
          <router-link
            v-for="item in navItems"
            :key="item.name"
            :to="{ name: item.name }"
            class="nav-item"
            :class="{ on: activeName === item.name }"
          >
            <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
            <span>{{ item.label }}</span>
          </router-link>
        </nav>
        <div class="side-foot">
          <el-icon><RefreshLeft /></el-icon>
          本地 MySQL 8 · 演示数据
        </div>
      </aside>

      <main class="main">
        <router-view />
      </main>
    </div>
  </div>
</template>

<style scoped>
.shell {
  min-height: 100%;
  background: var(--sh-bg);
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
  background: var(--sh-panel);
  border-bottom: 1px solid var(--sh-line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--sh-text);
  font-weight: 700;
  letter-spacing: 0.2px;
}

.logo {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: linear-gradient(135deg, var(--sh-brand), #12897b);
  color: var(--sh-brand-ink);
  font-size: 12px;
  font-weight: 800;
}

.badge {
  padding: 2px 7px;
  border: 1px solid var(--sh-line);
  border-radius: 99px;
  background: var(--sh-panel-2);
  color: var(--sh-muted);
  font-size: 11px;
  font-weight: 500;
}

.shop {
  padding-left: 12px;
  border-left: 1px solid var(--sh-line-2);
  color: var(--sh-muted);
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
  background: var(--sh-brand-tint);
  color: var(--sh-brand);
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
  color: var(--sh-text);
}

.user-role {
  font-size: 10px;
  color: var(--sh-muted);
}

.player-link {
  padding: 3px 9px;
  border: 1px solid var(--sh-brand-line);
  border-radius: 99px;
  background: var(--sh-brand-tint);
  color: var(--sh-brand);
  font-size: 11px;
  font-weight: 600;
}

.logout {
  color: var(--sh-muted);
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
  background: var(--sh-panel-2);
  border-right: 1px solid var(--sh-line);
}

.side-label {
  padding: 9px 10px 5px;
  color: var(--sh-faint);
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
  color: var(--sh-ink-2);
  font-size: 12.5px;
}

.nav-item:hover {
  background: var(--sh-panel);
  border-color: var(--sh-line);
}

.nav-item.on {
  background: var(--sh-brand-tint);
  border-color: var(--sh-brand-line);
  color: var(--sh-brand);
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
  border-top: 1px solid var(--sh-line-2);
  color: var(--sh-muted);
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
    border-bottom: 1px solid var(--sh-line);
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
</style>
