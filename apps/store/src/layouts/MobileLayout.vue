<script setup lang="ts">
</script>

<template>
  <div class="mobile-shell">
    <header class="mobile-top">
      <router-link :to="{ name: 'm-home' }" class="brand">StoryHouse</router-link>
      <span class="tag">玩家端</span>
      <span class="spacer" />
      <router-link :to="{ name: 'm-orders' }" class="link">我的订单</router-link>
    </header>
    <main class="mobile-main">
      <router-view />
    </main>
  </div>
</template>

<style scoped>
.mobile-shell {
  min-height: 100vh;
  background: linear-gradient(180deg, #eaf4f1 0%, var(--sh-bg) 220px);
}

.mobile-top {
  position: sticky;
  top: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 14px;
  background: rgba(255, 255, 255, 0.96);
  border-bottom: 1px solid var(--sh-line);
  backdrop-filter: blur(8px);
}

.brand {
  color: var(--sh-primary);
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.2px;
}

.tag {
  padding: 1px 7px;
  border: 1px solid #bfe3dc;
  border-radius: 99px;
  background: var(--sh-soft);
  color: var(--sh-primary);
  font-size: 10px;
}

.spacer {
  flex: 1;
}

.link {
  color: var(--sh-muted);
  font-size: 12px;
}

.mobile-main {
  max-width: 520px;
  margin: 0 auto;
  padding: 12px 14px 32px;
}
</style>
