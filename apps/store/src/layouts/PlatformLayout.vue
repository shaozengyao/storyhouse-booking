<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  DataBoard,
  DocumentChecked,
  Files,
  Iphone,
  Picture,
  Setting,
  Shop,
  SwitchButton,
  Tickets,
} from '@element-plus/icons-vue';
import { usePlatformAuthStore } from '@/stores/platform-auth';
import { isDesktopViewport, visiblePlatformMenu } from '@/utils/platform-menu';

const route = useRoute();
const router = useRouter();
const auth = usePlatformAuthStore();

const iconMap: Record<string, unknown> = {
  onboard: Shop,
  inspections: DocumentChecked,
  tickets: Tickets,
  reviews: Files,
  templates: DocumentChecked,
  banners: Picture,
  accounts: Setting,
};

const menuGroups = computed(() => visiblePlatformMenu(auth.permissions));
const activePath = computed(() => route.path);

const narrow = ref(!isDesktopViewport(window.innerWidth));
let query: MediaQueryList | null = null;

function syncNarrow(): void {
  narrow.value = !isDesktopViewport(window.innerWidth);
}

onMounted(() => {
  query = window.matchMedia('(max-width: 767px)');
  syncNarrow();
  query.addEventListener('change', syncNarrow);
  window.addEventListener('resize', syncNarrow);
});

onBeforeUnmount(() => {
  query?.removeEventListener('change', syncNarrow);
  window.removeEventListener('resize', syncNarrow);
});

async function handleLogout(): Promise<void> {
  await auth.logout();
  ElMessage.success('已退出平台账号');
  await router.replace({ name: 'platform-login' });
}
</script>

<template>
  <div class="platform-shell">
    <header class="platform-topbar">
      <router-link :to="{ name: 'platform-overview' }" class="brand">
        <span class="logo">S</span>
        <span class="brand-name">StoryHouse</span>
        <span class="badge">平台运营</span>
      </router-link>
      <span class="tenant-chip">全域 · 默认租户</span>
      <div class="spacer" />
      <div v-if="auth.user" class="user">
        <span class="avatar">{{ auth.user.name.slice(0, 1) }}</span>
        <span class="user-meta">
          <span class="user-name">{{ auth.user.name }}</span>
          <span class="user-role">{{ auth.roleLabel }}</span>
        </span>
      </div>
      <el-button text size="small" class="logout" @click="handleLogout">
        <el-icon><SwitchButton /></el-icon>
        退出
      </el-button>
    </header>

    <div v-if="narrow" class="desktop-only">
      <div class="desktop-card">
        <el-icon class="desktop-icon"><Iphone /></el-icon>
        <div class="desktop-title">请使用桌面端</div>
        <p class="desktop-text">
          平台运营端包含表格与批量操作，窄屏不可用。请使用宽度 ≥ 1024px 的桌面浏览器访问。
        </p>
        <el-button size="small" @click="handleLogout">退出平台账号</el-button>
      </div>
    </div>

    <div v-else class="platform-body">
      <aside class="platform-sidebar">
        <div class="side-label">平台运营</div>
        <nav class="nav">
          <router-link
            :to="{ name: 'platform-overview' }"
            class="nav-item"
            :class="{ on: activePath === '/platform' }"
          >
            <el-icon class="nav-icon"><DataBoard /></el-icon>
            <span>运营概览</span>
          </router-link>
        </nav>

        <template v-for="group in menuGroups" :key="group.label">
          <div class="side-label group-label">{{ group.label }}</div>
          <nav class="nav">
            <button
              v-for="item in group.items"
              :key="item.key"
              class="nav-item nav-disabled"
              type="button"
              disabled
            >
              <el-icon class="nav-icon"><component :is="iconMap[item.key] ?? Setting" /></el-icon>
              <span>{{ item.label }}</span>
              <span v-if="!item.ready" class="soon">待开放</span>
            </button>
          </nav>
        </template>

        <div class="side-foot">
          菜单按权限码显示；业务页将在 B3-1b 接入。<br />
          平台账号不可进入门店/员工/玩家接口。
        </div>
      </aside>

      <main class="platform-main">
        <router-view />
      </main>
    </div>
  </div>
</template>

<style scoped>
.platform-shell {
  min-height: 100%;
  background: var(--bg);
}

.platform-topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 12px;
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
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 7px;
  background: linear-gradient(135deg, var(--brand), var(--brand-2));
  color: var(--on-brand);
  font-size: 12px;
  font-weight: 800;
}

.brand-name {
  font-size: 13px;
}

.badge {
  padding: 2px 7px;
  border: 1px solid var(--gold-line);
  border-radius: 99px;
  background: var(--gold-tint);
  color: var(--gold);
  font-size: 10.5px;
  font-weight: 600;
}

.tenant-chip {
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 10.5px;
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
  width: 26px;
  height: 26px;
  place-items: center;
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
  color: var(--ink);
  font-size: 12px;
}

.user-role {
  color: var(--muted);
  font-size: 10px;
}

.logout {
  color: var(--muted);
}

.platform-body {
  display: flex;
  min-height: calc(100vh - 52px);
}

.platform-sidebar {
  position: sticky;
  top: 52px;
  flex-shrink: 0;
  width: 200px;
  height: calc(100vh - 52px);
  padding: 12px 9px 20px;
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

.group-label {
  margin-top: 8px;
  border-top: 1px solid var(--line-2);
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
  width: 100%;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-2);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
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

.nav-disabled {
  cursor: not-allowed;
  opacity: 0.62;
}

.nav-disabled:hover {
  background: transparent;
  border-color: transparent;
}

.nav-icon {
  font-size: 15px;
}

.soon {
  margin-left: auto;
  padding: 1px 5px;
  border: 1px solid var(--line);
  border-radius: 99px;
  color: var(--faint);
  font-size: 9.5px;
}

.platform-main {
  flex: 1;
  min-width: 0;
  padding: 16px 18px 40px;
}

.desktop-only {
  display: grid;
  min-height: calc(100vh - 52px);
  padding: 24px;
  place-items: center;
  background:
    radial-gradient(700px 360px at 50% -10%, rgba(63, 209, 180, 0.12) 0%, transparent 60%),
    var(--bg);
}

.desktop-card {
  max-width: 320px;
  padding: 24px 22px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  text-align: center;
}

.desktop-icon {
  color: var(--brand);
  font-size: 26px;
}

.desktop-title {
  margin-top: 8px;
  font-size: 16px;
  font-weight: 700;
}

.desktop-text {
  margin: 6px 0 16px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
}

@media (max-width: 1100px) {
  .tenant-chip {
    display: none;
  }
}

@media (max-width: 767px) {
  .platform-topbar {
    gap: 8px;
    padding: 0 10px;
  }

  .brand-name,
  .badge,
  .user-meta {
    display: none;
  }
}
</style>
