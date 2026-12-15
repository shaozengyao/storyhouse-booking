<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { reportsApi } from '@/api/ops';
import { useShopStore } from '@/stores/shop';
import type { OccupancyRow, ReportOverview, ThemeReportRow } from '@/types/domain';
import { addDaysStr, money, todayStr } from '@/utils/format';

const shopStore = useShopStore();
const from = ref(addDaysStr(todayStr(), -6));
const to = ref(todayStr());
const overview = ref<ReportOverview | null>(null);
const occupancy = ref<OccupancyRow[]>([]);
const themes = ref<ThemeReportRow[]>([]);
const channels = ref<Array<{ channel: string; total: number; amount: number; ratio: number }>>([]);
const groups = ref<{ total: number; confirmed: number; failed: number; successRate: number } | null>(null);
const loading = ref(false);

const maxOccupancy = computed(() => Math.max(100, ...occupancy.value.map((row) => row.occupancyRate)));

const channelLabels: Record<string, string> = {
  SELF: '自营线上',
  MEITUAN: '美团',
  DOUYIN: '抖音',
  OFFLINE: '线下',
};

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  loading.value = true;
  try {
    const [overviewData, occupancyData, themeData, channelData, groupData] = await Promise.all([
      reportsApi.overview(shopId),
      reportsApi.occupancy(shopId, from.value, to.value),
      reportsApi.themes(shopId, from.value, to.value),
      reportsApi.channels(shopId, from.value, to.value),
      reportsApi.groups(shopId, from.value, to.value),
    ]);
    overview.value = overviewData as ReportOverview;
    occupancy.value = occupancyData as OccupancyRow[];
    themes.value = themeData as ThemeReportRow[];
    channels.value = channelData as typeof channels.value;
    groups.value = groupData as typeof groups.value;
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">数据看板</div>
        <div class="page-sub">上座率、空场率、拼场成功率与主题排行（按开场日期统计）</div>
      </div>
      <div class="toolbar">
        <el-date-picker v-model="from" type="date" value-format="YYYY-MM-DD" style="width: 130px" />
        <span class="muted">至</span>
        <el-date-picker v-model="to" type="date" value-format="YYYY-MM-DD" style="width: 130px" />
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
      </div>
    </div>

    <div class="metric-grid">
      <div class="metric">
        <div class="metric-label">今日上座率</div>
        <div class="metric-value">{{ overview?.kpis.occupancyRate ?? 0 }}%</div>
        <div class="metric-foot">已开场场次实到 / 容量</div>
      </div>
      <div class="metric">
        <div class="metric-label">拼场成功率</div>
        <div class="metric-value">{{ groups?.successRate ?? 0 }}%</div>
        <div class="metric-foot">
          成局 {{ groups?.confirmed ?? 0 }} / 共 {{ groups?.total ?? 0 }}
        </div>
      </div>
      <div class="metric">
        <div class="metric-label">区间营收</div>
        <div class="metric-value">{{ money(themes.reduce((sum, item) => sum + item.revenue, 0)) }}</div>
        <div class="metric-foot">已支付金额合计</div>
      </div>
      <div class="metric">
        <div class="metric-label">空场率</div>
        <div class="metric-value">
          {{ occupancy.length ? occupancy[occupancy.length - 1].emptyRate : 0 }}%
        </div>
        <div class="metric-foot">取消场次 / 总场次</div>
      </div>
    </div>

    <div class="columns">
      <div class="card">
        <div class="card-head">
          <h2>近 7 天上座率</h2>
          <span class="small muted">实到 / 容量</span>
        </div>
        <div v-if="occupancy.length" class="bars">
          <div v-for="row in occupancy" :key="row.date" class="bar-col">
            <div class="bar-value">{{ row.occupancyRate }}%</div>
            <div class="bar-track">
              <div
                class="bar-fill"
                :style="{ height: `${Math.max(2, (row.occupancyRate / maxOccupancy) * 100)}%` }"
              />
            </div>
            <div class="bar-label">{{ row.date.slice(5) }}</div>
          </div>
        </div>
        <div v-else class="empty">区间内暂无数据</div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>渠道占比</h2>
          <span class="small muted">按订单数</span>
        </div>
        <div v-if="channels.length" class="channel-list">
          <div v-for="item in channels" :key="item.channel" class="channel-row">
            <span class="channel-name">{{ channelLabels[item.channel] ?? item.channel }}</span>
            <div class="channel-track">
              <div class="channel-fill" :style="{ width: `${item.ratio}%` }" />
            </div>
            <span class="channel-value">{{ item.total }} 单 · {{ item.ratio }}%</span>
          </div>
        </div>
        <div v-else class="empty">区间内暂无订单</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>主题排行</h2>
        <span class="small muted">按售出人数排序</span>
      </div>
      <el-table :data="themes" size="small" empty-text="暂无主题数据">
        <el-table-column label="主题" min-width="150">
          <template #default="{ row }">
            <div class="strong">{{ row.themeName }}</div>
            <div class="small muted">
              {{ row.type === 'SCRIPT' ? '剧本杀' : row.type === 'ESCAPE' ? '剧情密室' : 'NPC 互动馆' }}
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="slots" label="场次" width="80" />
        <el-table-column label="售出 / 容量" width="150">
          <template #default="{ row }">{{ row.soldSeats }} / {{ row.capacity }}</template>
        </el-table-column>
        <el-table-column label="上座率" width="150">
          <template #default="{ row }">
            <el-progress :percentage="Math.min(100, row.occupancyRate)" :stroke-width="6" />
          </template>
        </el-table-column>
        <el-table-column label="营收" width="120">
          <template #default="{ row }">{{ money(row.revenue) }}</template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<style scoped>
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 10px;
}

.bars {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  height: 170px;
  padding-top: 10px;
}

.bar-col {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  height: 100%;
}

.bar-value {
  color: var(--muted);
  font-size: 10.5px;
}

.bar-track {
  display: flex;
  flex: 1;
  align-items: flex-end;
  width: 100%;
  max-width: 26px;
  margin: 4px 0;
  border-radius: 4px;
  background: var(--panel-2);
}

.bar-fill {
  width: 100%;
  border-radius: 4px;
  background: linear-gradient(180deg, var(--brand), var(--brand-line));
}

.bar-label {
  color: var(--muted);
  font-size: 10px;
}

.channel-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 6px;
}

.channel-row {
  display: grid;
  grid-template-columns: 70px minmax(0, 1fr) 92px;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
}

.channel-track {
  height: 8px;
  border-radius: 99px;
  background: var(--panel-2);
  overflow: hidden;
}

.channel-fill {
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, var(--brand), var(--brand-line));
}

.channel-value {
  color: var(--muted);
  text-align: right;
}

@media (max-width: 1160px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>
