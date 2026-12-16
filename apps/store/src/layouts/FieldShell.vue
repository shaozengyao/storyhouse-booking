<template>
  <div class="field-shell">
    <router-view />
  </div>
</template>

<style scoped>
.field-shell {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--bg);
  color: var(--ink);
}
</style>
