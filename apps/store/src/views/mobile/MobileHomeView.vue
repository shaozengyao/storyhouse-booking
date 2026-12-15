<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { publicApi } from '@/api/public';
import { aiApi, eventsApi } from '@/api/ops';
import type { Shop, Theme } from '@/types/domain';
import { DEMO_MODE } from '@/utils/features';
import { dateTime, money, THEME_TYPE_LABELS } from '@/utils/format';

const shop = ref<Shop | null>(null);
const themes = ref<Theme[]>([]);
const aiFlags = ref<{
  provider: string;
  mock: boolean;
  entries: { tryon: boolean; shareCard: boolean; materials: boolean; compliance: boolean };
} | null>(null);
const loading = ref(false);

async function load(): Promise<void> {
  loading.value = true;
  try {
    const [shopInfo, themeList, flags] = await Promise.all([
      publicApi.shop('1'),
      publicApi.themes('1'),
      aiApi.flags('1').catch(() => null),
    ]);
    shop.value = shopInfo;
    themes.value = themeList;
    aiFlags.value = flags;
    void eventsApi.track('player_home_view', { shopId: '1' });
  } finally {
    loading.value = false;
  }
}

function tryAi(): void {
  void eventsApi.track('ai_tryon_entry_click', { shopId: '1', source: 'player_home' });
  ElMessage.info(
    DEMO_MODE && aiFlags.value?.provider === 'mock'
      ? 'AI 定妆照已接入 mock，请在小程序端体验完整生成流程'
      : '请在小程序端体验 AI 定妆照',
  );
}

onMounted(load);
</script>

<template>
  <div class="home" v-loading="loading">
    <section class="hero">
      <div class="hero-title">今晚，去哪儿入戏？</div>
      <div class="hero-sub">{{ shop?.name ?? '星栖剧场' }} · {{ shop?.city ?? '上海' }}</div>
      <div class="hero-meta">{{ shop?.address ?? '' }}</div>
    </section>

    <section class="ai-entry" @click="tryAi">
      <div class="ai-title">AI 定妆照 · 先看看你在这部戏里的样子</div>
      <div class="ai-sub">{{ DEMO_MODE ? 'V2 已接入 AI mock；完整流程请在小程序体验' : '完整流程请在小程序体验' }}</div>
    </section>

    <section class="themes">
      <div class="section-head">
        <span class="section-title">在售主题</span>
        <span class="small muted">{{ themes.length }} 个</span>
      </div>
      <div
        v-for="theme in themes"
        :key="theme.id"
        class="theme-card"
        @click="$router.push({ name: 'm-theme', params: { themeId: theme.id } })"
      >
        <div class="cover" :class="`cover-${theme.type}`">
          <span class="cover-type">{{ THEME_TYPE_LABELS[theme.type] ?? theme.type }}</span>
          <span class="cover-duration">{{ theme.durationMin }} 分钟</span>
        </div>
        <div class="theme-body">
          <div class="theme-name">{{ theme.name }}</div>
          <div class="tags">
            <span v-for="tag in theme.tags" :key="tag" class="tag">{{ tag }}</span>
            <span class="tag">{{ theme.minPlayers }}-{{ theme.maxPlayers }} 人</span>
          </div>
          <div class="theme-desc">{{ theme.description }}</div>
          <div class="theme-foot">
            <div class="price">
              <span class="price-main">{{ money(theme.priceSeat) }}</span>
              <span class="price-unit">/ 人起</span>
            </div>
            <div class="next">
              <template v-if="theme.nextSlotAt">最近 {{ dateTime(theme.nextSlotAt) }}</template>
              <template v-else>近 7 天暂无场次</template>
            </div>
          </div>
        </div>
      </div>
      <div v-if="!themes.length && !loading" class="empty">暂无可预约主题</div>
    </section>
  </div>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.hero {
  padding: 18px 16px;
  border-radius: 14px;
  background: linear-gradient(135deg, #0f766e 0%, #22a699 62%, #7cd0bd 100%);
  color: #fff;
  box-shadow: 0 16px 30px -22px rgba(15, 118, 110, 0.9);
}

.hero-title {
  font-size: 21px;
  font-weight: 800;
  letter-spacing: -0.4px;
}

.hero-sub {
  margin-top: 6px;
  font-size: 12px;
  opacity: 0.9;
}

.hero-meta {
  margin-top: 2px;
  font-size: 11px;
  opacity: 0.75;
}

.ai-entry {
  padding: 10px 14px;
  border: 1px dashed #9fd4ca;
  border-radius: 12px;
  background: #f1faf7;
  cursor: pointer;
}

.ai-title {
  color: var(--brand);
  font-size: 13px;
  font-weight: 600;
}

.ai-sub {
  margin-top: 2px;
  color: var(--muted);
  font-size: 10.5px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.section-title {
  font-size: 14px;
  font-weight: 700;
}

.themes {
  display: flex;
  flex-direction: column;
}

.theme-card {
  margin-bottom: 10px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: #fff;
  cursor: pointer;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.theme-card:active {
  transform: scale(0.995);
}

.cover {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: 92px;
  padding: 10px 12px;
  color: #fff;
}

.cover-SCRIPT {
  background: linear-gradient(135deg, #1f3a5f, #2f6b8f 60%, #6aa9b8);
}

.cover-ESCAPE {
  background: linear-gradient(135deg, #4a2b45, #8b4a5f 60%, #c98f7a);
}

.cover-NPC_HALL {
  background: linear-gradient(135deg, #1f4d4a, #2f8a72 60%, #a7d8a1);
}

.cover-type {
  padding: 2px 8px;
  border-radius: 99px;
  background: rgba(255, 255, 255, 0.22);
  font-size: 11px;
  font-weight: 600;
}

.cover-duration {
  font-size: 11px;
  opacity: 0.9;
}

.theme-body {
  padding: 10px 12px 12px;
}

.theme-name {
  font-size: 15px;
  font-weight: 700;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 5px 0;
}

.tag {
  padding: 1px 7px;
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--ink-2);
  font-size: 10.5px;
}

.theme-desc {
  display: -webkit-box;
  overflow: hidden;
  color: var(--muted);
  font-size: 11.5px;
  line-height: 1.65;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.theme-foot {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  margin-top: 8px;
}

.price-main {
  color: #c2410c;
  font-size: 17px;
  font-weight: 800;
}

.price-unit {
  margin-left: 2px;
  color: var(--muted);
  font-size: 10.5px;
}

.next {
  color: var(--muted);
  font-size: 10.5px;
}
</style>
