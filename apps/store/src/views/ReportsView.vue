<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Download, Refresh } from '@element-plus/icons-vue';
import { reportsApi } from '@/api/ops';
import { getStoredToken } from '@/api/http';
import { useShopStore } from '@/stores/shop';
import type {
  AttributionCell,
  AttributionMatrix,
  AttributionMatrixRow,
  AttributionOrderRow,
  AttributionResult,
  OccupancyRow,
  ReportOverview,
  ShareFunnelResult,
  ThemeReportRow,
} from '@/types/domain';
import { addDaysStr, money, todayStr } from '@/utils/format';

const shopStore = useShopStore();
const route = useRoute();
const router = useRouter();
const from = ref(addDaysStr(todayStr(), -6));
const to = ref(todayStr());
const overview = ref<ReportOverview | null>(null);
const occupancy = ref<OccupancyRow[]>([]);
const themes = ref<ThemeReportRow[]>([]);
const channels = ref<Array<{ channel: string; total: number; amount: number; ratio: number }>>([]);
const groups = ref<{ total: number; confirmed: number; failed: number; successRate: number } | null>(null);
const attribution = ref<Record<'material' | 'channel' | 'card', AttributionResult | null>>({
  material: null,
  channel: null,
  card: null,
});
const attributionTab = ref<'material' | 'channel' | 'card'>('material');
const matrix = ref<AttributionMatrix | null>(null);
const loading = ref(false);
const attrLoading = ref(false);
const exporting = ref(false);

/** 来源归因 Tab 下的第二个子视图：分享漏斗（C-10） */
const subView = ref<'matrix' | 'funnel'>('matrix');
const funnel = ref<ShareFunnelResult | null>(null);
const funnelLoading = ref(false);

const drawerVisible = ref(false);
const drawerLoading = ref(false);
const drawerCell = ref<{ rowKey: string; colKey: string; rowLabel: string; colLabel: string } | null>(
  null,
);
const drawerOrders = ref<AttributionOrderRow[]>([]);
const drawerTotal = ref(0);
const drawerPage = ref(1);
const DRAWER_PAGE_SIZE = 20;

const maxOccupancy = computed(() => Math.max(100, ...occupancy.value.map((row) => row.occupancyRate)));
const attributionCurrent = computed(() => attribution.value[attributionTab.value]);
const attributionGroups = [
  { key: 'material', label: '按物料' },
  { key: 'channel', label: '按渠道' },
  { key: 'card', label: '按分享卡' },
] as const;
const matrixColumnLabel = computed(() => {
  if (attributionTab.value === 'channel') return '下单渠道';
  if (attributionTab.value === 'card') return '分享卡版式';
  return '物料码';
});
const matrixEmpty = computed(() => !matrix.value || matrix.value.totals.orders === 0);

const channelLabels: Record<string, string> = {
  SELF: '自营线上',
  MINI: '小程序',
  MEITUAN: '美团',
  DOUYIN: '抖音',
  OFFLINE: '线下',
};

function cellOf(row: { cells?: AttributionCell[] }, key: string): AttributionCell {
  return (
    row.cells?.find((cell) => cell.key === key) ?? {
      key,
      label: key,
      orders: 0,
      paidOrders: 0,
      confirmedOrders: 0,
      confirmRate: null,
      insufficientSample: true,
    }
  );
}

function syncQuery(): void {
  void router.replace({
    query: { ...route.query, from: from.value, to: to.value, group: attributionTab.value },
  });
}

async function loadAttribution(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  attrLoading.value = true;
  try {
    const [materialData, channelAttr, cardAttr, matrixData] = await Promise.all([
      reportsApi.attribution(shopId, 'material', from.value, to.value),
      reportsApi.attribution(shopId, 'channel', from.value, to.value),
      reportsApi.attribution(shopId, 'card', from.value, to.value),
      reportsApi.attributionMatrix(shopId, attributionTab.value, from.value, to.value),
    ]);
    attribution.value = {
      material: materialData,
      channel: channelAttr,
      card: cardAttr,
    };
    matrix.value = matrixData;
  } catch {
    // 部分失败保留旧矩阵，不整页报错（UI §2.4）
  } finally {
    attrLoading.value = false;
  }
}

/** 分享漏斗与归因矩阵同一区间，独立加载失败不影响矩阵 */
async function loadFunnel(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  funnelLoading.value = true;
  try {
    funnel.value = await reportsApi.shareFunnel(shopId, from.value, to.value);
  } catch {
    // 保留上次结果
  } finally {
    funnelLoading.value = false;
  }
}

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

async function exportCsv(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  exporting.value = true;
  try {
    const url = reportsApi.attributionCsvUrl(shopId, {
      groupBy: attributionTab.value,
      from: from.value,
      to: to.value,
    });
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      throw new Error(body?.message ?? '导出失败，请稍后重试');
    }
    const blob = await response.blob();
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const matched = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    const filename = matched ? decodeURIComponent(matched[1]) : '归因.csv';
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
    ElMessage.success('导出完成');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '导出失败，请稍后重试');
  } finally {
    exporting.value = false;
  }
}

async function loadDrawer(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId || !drawerCell.value) {
    return;
  }
  drawerLoading.value = true;
  try {
    const result = await reportsApi.attributionOrders(shopId, {
      groupBy: attributionTab.value,
      rowKey: drawerCell.value.rowKey,
      colKey: drawerCell.value.colKey,
      from: from.value,
      to: to.value,
      page: drawerPage.value,
      pageSize: DRAWER_PAGE_SIZE,
    });
    drawerOrders.value = result.rows;
    drawerTotal.value = result.total;
  } finally {
    drawerLoading.value = false;
  }
}

function onCellClick(row: AttributionMatrixRow, column: { property?: string }): void {
  const colKey = column.property;
  if (!colKey || !matrix.value?.amountVisible) {
    return;
  }
  const cell = row.cells.find((item) => item.key === colKey);
  if (!cell || cell.orders === 0) {
    return;
  }
  drawerCell.value = { rowKey: row.key, colKey, rowLabel: row.label, colLabel: cell.label };
  drawerPage.value = 1;
  drawerVisible.value = true;
  void loadDrawer();
}

function changePage(page: number): void {
  drawerPage.value = page;
  void loadDrawer();
}

watch(attributionTab, async () => {
  syncQuery();
  await loadAttribution();
});

watch([from, to], async () => {
  syncQuery();
  await Promise.all([loadAttribution(), loadFunnel()]);
});

onMounted(async () => {
  const group = String(route.query.group ?? '');
  if (group === 'material' || group === 'channel' || group === 'card') {
    attributionTab.value = group;
  }
  if (typeof route.query.from === 'string' && route.query.from) {
    from.value = route.query.from;
  }
  if (typeof route.query.to === 'string' && route.query.to) {
    to.value = route.query.to;
  }
  if (route.query.view === 'funnel') {
    subView.value = 'funnel';
  }
  await shopStore.ensureLoaded();
  await Promise.all([load(), loadAttribution(), loadFunnel()]);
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
        <el-button plain @click="router.push({ name: 'reconciliation' })">对账</el-button>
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

    <div class="card attribution-card">
      <div class="card-head">
        <h2>来源归因</h2>
        <div class="attr-tabs" role="tablist">
          <button
            v-for="group in attributionGroups"
            :key="group.key"
            type="button"
            role="tab"
            :aria-selected="attributionTab === group.key"
            :class="{ on: attributionTab === group.key }"
            @click="attributionTab = group.key"
          >
            {{ group.label }}
          </button>
        </div>
        <span class="small muted">
          数据更新至 {{ matrix?.updatedAt?.slice(11, 16) ?? '—' }}
        </span>
        <el-tooltip
          placement="top"
          content="实收 = 支付 − 退款；未归因订单不丢弃；样本阈值 30，支付订单 <30 不展示转化率"
        >
          <span class="attr-tip">ⓘ 口径</span>
        </el-tooltip>
        <el-button
          v-if="matrix?.amountVisible"
          size="small"
          :loading="exporting"
          :icon="Download"
          @click="exportCsv"
        >
          导出 CSV
        </el-button>
      </div>

      <div class="sub-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="subView === 'matrix'"
          :class="{ on: subView === 'matrix' }"
          @click="subView = 'matrix'"
        >
          归因矩阵
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="subView === 'funnel'"
          :class="{ on: subView === 'funnel' }"
          @click="subView = 'funnel'; !funnel && loadFunnel()"
        >
          分享漏斗
        </button>
      </div>

      <template v-if="subView === 'matrix'">
      <div v-if="matrixEmpty" class="matrix-empty">
        <div class="matrix-empty-title">近 7 天没有可归因的订单</div>
        <div class="small muted">有订单后，渠道 × {{ matrixColumnLabel }} 的转化与实收会在这里汇总</div>
        <el-button size="small" :loading="attrLoading" @click="loadAttribution">刷新数据</el-button>
      </div>

      <template v-else>
        <div class="matrix-wrap">
          <el-table
            :data="matrix?.rows ?? []"
            size="small"
            class="attr-matrix"
            @cell-click="onCellClick"
          >
            <el-table-column label="渠道" width="152" fixed>
              <template #default="{ row }">
                <div class="strong">{{ row.label }}</div>
                <div class="small muted">{{ row.orders }} 单</div>
              </template>
            </el-table-column>
            <el-table-column
              v-for="column in matrix?.columns ?? []"
              :key="column.key"
              :prop="column.key"
              :label="column.label"
              width="132"
            >
              <template #default="{ row }">
                <div class="cell">
                  <div v-if="matrix?.amountVisible" class="cell-amount">
                    {{ cellOf(row, column.key).orders === 0 ? '—' : money(cellOf(row, column.key).netAmount ?? 0) }}
                  </div>
                  <div class="cell-meta">
                    支付 {{ cellOf(row, column.key).paidOrders }} · 成局
                    {{ cellOf(row, column.key).confirmedOrders }}
                  </div>
                  <div class="cell-rate">
                    <span v-if="cellOf(row, column.key).orders === 0" class="muted">—</span>
                    <span
                      v-else-if="cellOf(row, column.key).insufficientSample"
                      class="sample-badge"
                    >
                      样本不足
                    </span>
                    <span v-else>{{ cellOf(row, column.key).confirmRate }}%</span>
                  </div>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div class="matrix-total">
          <span class="strong">合计</span>
          <span v-if="matrix?.amountVisible">实收 {{ money(matrix?.totals.netAmount ?? 0) }}</span>
          <span>支付 {{ matrix?.totals.paidOrders ?? 0 }}</span>
          <span>成局 {{ matrix?.totals.confirmedOrders ?? 0 }}</span>
          <span>
            转化
            {{ matrix?.totals.confirmRate === null ? '—' : `${matrix?.totals.confirmRate}%` }}
          </span>
          <span class="consistency" :class="matrix?.consistent ? 'ok' : 'bad'">
            {{
              matrix?.consistent
                ? '与看板实收一致 ✓'
                : `与看板实收差 ${money(matrix?.revenueDiff ?? 0)}`
            }}
          </span>
        </div>
        <div v-if="!matrix?.amountVisible" class="small muted attr-foot">
          当前角色不展示金额，渠道与订单数据仍可正常查看。
        </div>
      </template>

      <div class="attr-divider">
        <span>分组明细</span>
      </div>

      <el-alert
        v-if="attributionCurrent?.insufficientSample"
        type="info"
        :closable="false"
        show-icon
        title="样本不足（n<30），仅作方向参考，不构成 ROI 结论"
        class="attr-alert"
      />

      <el-table :data="attributionCurrent?.rows ?? []" size="small" empty-text="区间内暂无归因数据">
        <el-table-column label="来源" min-width="140">
          <template #default="{ row }">
            <span class="strong">{{ row.label }}</span>
            <span class="small muted"> · {{ row.key }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="orders" label="下单" width="78" />
        <el-table-column label="支付" width="126">
          <template #default="{ row }">
            <span>{{ row.paidOrders }}</span>
            <span v-if="row.insufficientSample" class="small muted"> · 样本不足</span>
            <span v-else> · {{ row.paidRate }}%</span>
          </template>
        </el-table-column>
        <el-table-column label="成局" width="126">
          <template #default="{ row }">
            <span>{{ row.confirmedOrders }}</span>
            <span v-if="row.insufficientSample" class="small muted"> · 样本不足</span>
            <span v-else> · {{ row.confirmRate }}%</span>
          </template>
        </el-table-column>
        <el-table-column v-if="attributionCurrent?.amountVisible" label="实收" width="112">
          <template #default="{ row }">{{ money(row.netAmount) }}</template>
        </el-table-column>
        <el-table-column label="样本" width="86">
          <template #default="{ row }">
            <el-tag v-if="row.insufficientSample" size="small" type="info" effect="plain">
              n&lt;30
            </el-tag>
            <span v-else class="small muted">n={{ row.orders }}</span>
          </template>
        </el-table-column>
      </el-table>

      <div v-if="attributionCurrent?.amountVisible" class="small muted attr-foot">
        实收 = 支付 − 退款，与区间营收同源；前台账号不返回金额列。
      </div>
      </template>

      <template v-else>
        <div v-loading="funnelLoading" class="funnel">
          <div class="funnel-steps">
            <div class="funnel-step">
              <div class="funnel-step__label">分享数</div>
              <div class="funnel-step__value">{{ funnel?.summary.shares ?? 0 }}</div>
            </div>
            <div class="funnel-step">
              <div class="funnel-step__label">打开数</div>
              <div class="funnel-step__value">{{ funnel?.summary.opens ?? 0 }}</div>
            </div>
            <div class="funnel-step">
              <div class="funnel-step__label">访问人数</div>
              <div class="funnel-step__value">{{ funnel?.summary.visitors ?? 0 }}</div>
            </div>
            <div class="funnel-step">
              <div class="funnel-step__label">带来下单</div>
              <div class="funnel-step__value">{{ funnel?.summary.orders ?? 0 }}</div>
            </div>
            <div class="funnel-step">
              <div class="funnel-step__label">支付转化</div>
              <div class="funnel-step__value">{{ funnel?.summary.conversionRate ?? 0 }}%</div>
            </div>
          </div>

          <el-alert
            v-if="funnel?.summary.insufficientSample"
            type="info"
            :closable="false"
            show-icon
            title="分享样本不足（n<30），仅作方向参考"
            class="attr-alert"
          />

          <div class="attr-divider"><span>按分享卡版式</span></div>
          <el-table :data="funnel?.byCard ?? []" size="small" empty-text="区间内暂无分享">
            <el-table-column prop="key" label="版式" min-width="120" />
            <el-table-column prop="shares" label="分享" width="76" />
            <el-table-column prop="opens" label="打开" width="76" />
            <el-table-column prop="visitors" label="访问人数" width="96" />
            <el-table-column prop="orders" label="下单" width="76" />
            <el-table-column prop="paidOrders" label="支付" width="76" />
            <el-table-column label="转化" width="86">
              <template #default="{ row }">{{ row.conversionRate }}%</template>
            </el-table-column>
          </el-table>

          <div class="attr-divider"><span>按主题</span></div>
          <el-table :data="funnel?.byTheme ?? []" size="small" empty-text="区间内暂无分享">
            <el-table-column label="主题" min-width="140">
              <template #default="{ row }">{{ row.themeName ?? row.key }}</template>
            </el-table-column>
            <el-table-column prop="shares" label="分享" width="76" />
            <el-table-column prop="visitors" label="访问人数" width="96" />
            <el-table-column prop="orders" label="下单" width="76" />
            <el-table-column prop="paidOrders" label="支付" width="76" />
            <el-table-column label="转化" width="86">
              <template #default="{ row }">{{ row.conversionRate }}%</template>
            </el-table-column>
          </el-table>

          <div class="attr-divider"><span>按天</span></div>
          <el-table :data="funnel?.byDay ?? []" size="small" empty-text="区间内暂无分享">
            <el-table-column prop="day" label="日期" width="120" />
            <el-table-column prop="shares" label="分享" width="76" />
            <el-table-column prop="opens" label="打开" width="76" />
            <el-table-column prop="orders" label="下单" width="76" />
            <el-table-column prop="paidOrders" label="支付" width="76" />
          </el-table>

          <div class="small muted attr-foot">
            分享数按 share_link 创建时间统计；访问人数按 visitor_key 去重；带来下单/支付为异步累加，允许 5 分钟延迟。
          </div>
        </div>
      </template>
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

    <el-drawer v-model="drawerVisible" title="订单归因" size="480px">
      <div v-if="drawerCell" class="drawer-head">
        <span class="strong">{{ drawerCell.rowLabel }} · {{ drawerCell.colLabel }}</span>
        <span class="small muted">共 {{ drawerTotal }} 单</span>
      </div>
      <el-table
        v-loading="drawerLoading"
        :data="drawerOrders"
        size="small"
        empty-text="该单元格暂无订单"
      >
        <el-table-column label="订单 / 时间" min-width="150">
          <template #default="{ row }">
            <div class="strong mono">{{ row.orderNo }}</div>
            <div class="small muted">{{ row.createdAt.slice(5, 16).replace('T', ' ') }}</div>
          </template>
        </el-table-column>
        <el-table-column label="主题" min-width="110">
          <template #default="{ row }">
            <div>{{ row.themeName }}</div>
            <div class="small muted">{{ row.seats }} 人 · {{ row.phoneMasked }}</div>
          </template>
        </el-table-column>
        <el-table-column label="实收" width="92" align="right">
          <template #default="{ row }">
            <span class="mono">{{ money(row.netAmount) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="96" />
      </el-table>
      <el-pagination
        v-if="drawerTotal > DRAWER_PAGE_SIZE"
        class="drawer-page"
        layout="prev, pager, next"
        :page-size="DRAWER_PAGE_SIZE"
        :total="drawerTotal"
        :current-page="drawerPage"
        @current-change="changePage"
      />
    </el-drawer>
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

.attr-tabs {
  display: inline-flex;
  gap: 4px;
  margin-right: auto;
}

.attr-tabs button {
  padding: 3px 10px;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: transparent;
  color: var(--muted);
  font-size: 11.5px;
  cursor: pointer;
}

.attr-tabs button.on {
  border-color: var(--brand-line);
  background: rgba(143, 174, 255, 0.12);
  color: var(--text);
}

.attr-tip {
  color: var(--muted);
  font-size: 11.5px;
  cursor: help;
}

/* 来源归因 Tab 下的两个子视图：归因矩阵 / 分享漏斗 */
.sub-tabs {
  display: inline-flex;
  gap: 4px;
  margin-bottom: 10px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.sub-tabs button {
  padding: 4px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
}

.sub-tabs button.on {
  background: var(--panel-2, rgba(143, 174, 255, 0.12));
  color: var(--text);
}

.funnel-steps {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}

.funnel-step {
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.funnel-step__label {
  color: var(--muted);
  font-size: 11.5px;
}

.funnel-step__value {
  margin-top: 2px;
  color: var(--text);
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.attr-alert {
  margin-bottom: 8px;
}

.attr-foot {
  margin-top: 6px;
}

.attr-divider {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 14px 0 8px;
  color: var(--muted);
  font-size: 11.5px;
}

.attr-divider::after {
  flex: 1;
  height: 1px;
  background: var(--line);
  content: '';
}

.matrix-wrap {
  overflow-x: auto;
}

.attr-matrix :deep(.el-table__cell) {
  height: 96px;
  padding: 6px 8px;
}

.attr-matrix :deep(thead .el-table__cell) {
  height: 36px;
  padding: 2px 8px;
}

.cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cell-amount {
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.cell-meta {
  color: var(--muted);
  font-size: 11px;
}

.cell-rate {
  color: var(--ink-2, var(--text));
  font-size: 11px;
}

.sample-badge {
  padding: 0 6px;
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--muted);
  font-size: 10px;
}

.matrix-total {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-top: none;
  border-radius: 0 0 6px 6px;
  background: var(--panel-2);
  font-size: 12px;
}

.matrix-total .consistency.ok {
  color: var(--green, #4caf7d);
}

.matrix-total .consistency.bad {
  color: var(--red, #e05b5b);
}

.matrix-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 32px 12px;
  border: 1px dashed var(--line);
  border-radius: 6px;
}

.matrix-empty-title {
  font-size: 13px;
  font-weight: 600;
}

.drawer-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 8px;
}

.drawer-page {
  margin-top: 10px;
  justify-content: flex-end;
}

.mono {
  font-variant-numeric: tabular-nums;
}
</style>
