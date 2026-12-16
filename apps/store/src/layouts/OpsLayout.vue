<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { DocumentChecked, SwitchButton } from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';
import { ROLE_LABELS } from '@/types/api';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const navItems = [{ name: 'ops-reviews', label: '主题审核', icon: DocumentChecked }] as const;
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
  <div class="ops-shell">
    <header class="ops-topbar">
      <router-link :to="{ name: 'ops-reviews' }" class="brand">
        <span class="logo">S</span>
        <span class="brand-name">StoryHouse</span>
        <span class="badge">运营</span>
      </router-link>
      <div class="spacer" />
      <div class="user">
        <span class="avatar">{{ auth.user?.name?.slice(0, 1) ?? '运' }}</span>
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

    <div class="ops-body">
      <aside class="ops-sidebar">
        <div class="side-label">平台运营</div>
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
        <div class="side-foot">可见门店由账号绑定范围决定</div>
      </aside>

      <main class="ops-main">
        <router-view />
      </main>
    </div>
  </div>
</template>

<style scoped>
.ops-shell {
  min-height: 100%;
  background: var(--bg);
}

.ops-topbar {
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

.ops-body {
  display: flex;
  min-height: calc(100vh - 52px);
}

.ops-sidebar {
  position: sticky;
  top: 52px;
  flex-shrink: 0;
  width: 190px;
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
  margin-top: 14px;
  padding: 8px 10px;
  border-top: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.6;
}

.ops-main {
  flex: 1;
  min-width: 0;
  padding: 16px 18px 40px;
}

@media (max-width: 900px) {
  .ops-body {
    flex-direction: column;
  }

  .ops-sidebar {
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
  }

  .nav-item {
    padding: 6px 10px;
  }

  .ops-main {
    padding: 12px 10px 28px;
  }
}

@media (max-width: 420px) {
  .ops-topbar {
    gap: 8px;
    padding: 0 10px;
  }

  .brand-name {
    display: none;
  }

  .user-meta {
    display: none;
  }
}
</style>
