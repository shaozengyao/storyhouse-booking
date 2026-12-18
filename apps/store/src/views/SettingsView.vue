<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type {
  MaterialDraftResult,
  MaterialItem,
  MaterialItemType,
} from '@storyhouse/types';
import { aiApi, type AiSettings } from '@/api/ops';
import { shopsApi, type ShopConfig } from '@/api/shops';
import ImportWizard from '@/components/settings/ImportWizard.vue';
import AddonServicePanel from '@/components/settings/AddonServicePanel.vue';
import SubscriptionPanel from '@/components/settings/SubscriptionPanel.vue';
import ThemeFormDrawer from '@/components/settings/ThemeFormDrawer.vue';
import ThemeAssetPackDrawer from '@/components/settings/ThemeAssetPackDrawer.vue';
import MediaThumb from '@/components/settings/MediaThumb.vue';
import RoomFormDrawer from '@/components/settings/RoomFormDrawer.vue';
import PrecheckPanel from '@/components/settings/PrecheckPanel.vue';
import SubmitReviewDialog from '@/components/settings/SubmitReviewDialog.vue';
import { useShopStore } from '@/stores/shop';
import { useAuthStore } from '@/stores/auth';
import type { Room, Staff, Theme } from '@/types/domain';
import { money, ROLE_TYPE_LABELS, THEME_TYPE_LABELS } from '@/utils/format';

const shopStore = useShopStore();
const auth = useAuthStore();

const activeTab = ref('themes');
const themes = ref<Theme[]>([]);
const rooms = ref<Room[]>([]);
const staff = ref<Staff[]>([]);
const config = ref<ShopConfig | null>(null);
const saving = ref(false);

const form = reactive({
  depositRate: 30,
  minDepositPerPerson: 50,
  groupDeadlineMinutes: 120,
  payTimeoutMinutes: 15,
  rescheduleLimitMinutes: 240,
  checkinEarlyMinutes: 30,
  checkinLateMinutes: 30,
  defaultBufferMin: 30,
  overtimeUnitPrice: 0,
  dailyOfferEnabled: false,
  promoMinPriceRatio: 50,
  weeklyReportEnabled: true,
  costumeIncluded: false,
});

const canEdit = () => auth.user?.roles.includes('SHOP_MANAGER');

/** 主题表：标签最多 3 个、卖点摘要最多 2 条，避免行高被长简介撑开 */
function themeTags(row: Theme): string[] {
  return (row.tags ?? []).filter(Boolean).slice(0, 3);
}

function themeSelling(row: Theme): string {
  const raw = row.sellingPoints;
  const points = Array.isArray(raw) ? raw : String(raw ?? '').split('|');
  return points
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ');
}

// ---------------- 门店 / 主题 AI 开关（D-25） ----------------
const aiSettings = ref<AiSettings | null>(null);
const aiSettingsSaving = ref(false);
const shopAiEnabled = computed(() => aiSettings.value?.shopEnabled !== false);

function themeAiEnabled(themeId: string): boolean {
  return aiSettings.value?.themes.find((item) => item.themeId === themeId)?.themeEnabled === true;
}

async function loadAiSettings(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  try {
    aiSettings.value = await aiApi.settings(shopId);
  } catch {
    aiSettings.value = null;
  }
}

async function toggleShopAi(value: boolean): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  aiSettingsSaving.value = true;
  try {
    aiSettings.value = await aiApi.updateSettings({ shopId, shopEnabled: value });
    ElMessage.success(value ? '已开启门店 AI 能力' : '已关闭门店 AI 能力，玩家端入口同步隐藏');
  } catch (err) {
    await loadAiSettings();
    ElMessage.error((err as Error).message);
  } finally {
    aiSettingsSaving.value = false;
  }
}

async function toggleThemeAi(theme: Theme, value: boolean): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  aiSettingsSaving.value = true;
  try {
    aiSettings.value = await aiApi.updateSettings({
      shopId,
      themes: [{ themeId: theme.id, enabled: value }],
    });
    ElMessage.success(value ? `已开启《${theme.name}》的 AI 能力` : `已关闭《${theme.name}》的 AI 能力`);
  } catch (err) {
    await loadAiSettings();
    ElMessage.error((err as Error).message);
  } finally {
    aiSettingsSaving.value = false;
  }
}

// ---------------- AI-07 物料生成抽屉 ----------------
const MATERIAL_TABS: Array<{ key: MaterialItemType; label: string }> = [
  { key: 'ROLE_CARD', label: '角色卡' },
  { key: 'CLUE_CARD', label: '线索卡' },
  { key: 'DM_MANUAL', label: 'DM 手册' },
  { key: 'RISK_NOTE', label: '风险提示' },
];
const materialOpen = ref(false);
const materialTheme = ref<Theme | null>(null);
const material = ref<MaterialDraftResult | null>(null);
const materialTab = ref<MaterialItemType>('ROLE_CARD');
const materialLoading = ref(false);
const materialForm = reactive({ players: 6, durationMin: 120 });
const materialDraft = computed(() => material.value);
const materialStatusText = computed(() => {
  const status = material.value?.status;
  return status === 'ADOPTED' ? '已确认，可打印' : status === 'DISCARDED' ? '已驳回' : '草稿 · 待人工确认';
});

// ---------------- B2.5 块④ 主题 / 场地 / 预检 / 提交审核 ----------------
const themeDrawerOpen = ref(false);
const editingThemeId = ref<string | null>(null);
const precheckOpen = ref(false);
const precheckTheme = ref<Theme | null>(null);
const submitOpen = ref(false);
const submitTheme = ref<Theme | null>(null);
const roomDrawerOpen = ref(false);
const editingRoom = ref<Room | null>(null);
const assetPackOpen = ref(false);
const assetPackTheme = ref<Theme | null>(null);

const canReview = computed(() => auth.user?.roles.includes('SHOP_MANAGER'));

function reviewStatusMeta(theme: Theme): {
  label: string;
  type: 'success' | 'warning' | 'danger' | 'info';
} {
  if (theme.reviewStatus === 'PENDING') return { label: '待审', type: 'warning' };
  if (theme.reviewStatus === 'APPROVED') {
    return theme.contentReviewStatus === 'PENDING'
      ? { label: '待复审', type: 'warning' }
      : { label: '已通过', type: 'success' };
  }
  if (theme.reviewStatus === 'REJECTED') return { label: '已驳回', type: 'danger' };
  if (theme.reviewStatus === 'TAKEN_DOWN') return { label: '已下线', type: 'info' };
  return { label: '草稿', type: 'info' };
}

function openThemeCreate(): void {
  editingThemeId.value = null;
  themeDrawerOpen.value = true;
}

function openThemeEdit(theme: Theme): void {
  editingThemeId.value = theme.id;
  themeDrawerOpen.value = true;
}

function openPrecheck(theme: Theme): void {
  precheckTheme.value = theme;
  precheckOpen.value = true;
}

function openSubmit(theme: Theme): void {
  submitTheme.value = theme;
  submitOpen.value = true;
}

function openAssetPack(theme: Theme): void {
  assetPackTheme.value = theme;
  assetPackOpen.value = true;
}

/** 空素材抽屉里点「去补充素材」：回到该主题的编辑表单 */
function editFromAssetPack(): void {
  const theme = assetPackTheme.value;
  if (theme) {
    openThemeEdit(theme);
  }
}

function openRoomCreate(): void {
  editingRoom.value = null;
  roomDrawerOpen.value = true;
}

function openRoomEdit(room: Room): void {
  editingRoom.value = room;
  roomDrawerOpen.value = true;
}

async function reloadThemes(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  const [themeList] = await Promise.all([shopsApi.themes(shopId), loadAiSettings()]);
  themes.value = themeList;
}

async function reloadRooms(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  rooms.value = await shopsApi.rooms(shopId);
}

function materialItems(type: MaterialItemType): MaterialItem[] {
  return material.value?.items.filter((item) => item.itemType === type) ?? [];
}

function itemStatus(status: MaterialItem['status']): { label: string; type: 'info' | 'warning' | 'success' } {
  if (status === 'ADOPTED') return { label: '已采用', type: 'success' };
  if (status === 'DISCARDED') return { label: '已驳回', type: 'info' };
  return { label: '草稿', type: 'warning' };
}

async function openMaterials(theme: Theme): Promise<void> {
  materialTheme.value = theme;
  materialOpen.value = true;
  material.value = null;
  materialTab.value = 'ROLE_CARD';
  materialForm.players = theme.minPlayers ?? 6;
  materialForm.durationMin = theme.durationMin ?? 120;
  materialLoading.value = true;
  try {
    material.value = await aiApi.latestMaterials(theme.id);
  } catch {
    material.value = null;
  } finally {
    materialLoading.value = false;
  }
}

async function generateMaterials(): Promise<void> {
  const theme = materialTheme.value;
  if (!theme) {
    return;
  }
  materialLoading.value = true;
  try {
    const res = await aiApi.materials({
      themeId: theme.id,
      players: materialForm.players,
      durationMin: materialForm.durationMin,
    });
    material.value = res.result;
    ElMessage.success(`已生成 v${res.result.versionNo} 草稿，确认后可用于打印或开场`);
  } finally {
    materialLoading.value = false;
  }
}

async function reviewItem(item: MaterialItem, action: 'ADOPT' | 'DISCARD'): Promise<void> {
  if (!material.value) {
    return;
  }
  let note = '';
  if (action === 'DISCARD') {
    try {
      const { value } = await ElMessageBox.prompt('请填写驳回原因（会写入审计日志）', '驳回物料', {
        inputValue: '表述与主题设定不符',
        confirmButtonText: '确认驳回',
        cancelButtonText: '取消',
      });
      note = String(value ?? '').trim();
    } catch {
      return;
    }
  }
  materialLoading.value = true;
  try {
    const result = await aiApi.reviewMaterials(material.value.assetNo, {
      action,
      itemIds: [item.id],
      note: note || undefined,
    });
    material.value = { ...material.value, status: result.status, items: result.items };
    ElMessage.success(action === 'ADOPT' ? '已采用该条物料' : '已驳回该条物料');
  } finally {
    materialLoading.value = false;
  }
}

async function reviewAll(action: 'ADOPT' | 'DISCARD'): Promise<void> {
  if (!material.value) {
    return;
  }
  let note = '';
  try {
    if (action === 'ADOPT') {
      await ElMessageBox.confirm('确认全部采用？确认后该草稿可用于打印与开场。', '全部采用', {
        confirmButtonText: '确认采用',
        cancelButtonText: '再看看',
        type: 'warning',
      });
    } else {
      const { value } = await ElMessageBox.prompt('请填写驳回原因（会写入审计日志）', '驳回整份草稿', {
        inputValue: '内容需要重新生成',
        confirmButtonText: '确认驳回',
        cancelButtonText: '取消',
      });
      note = String(value ?? '').trim();
    }
  } catch {
    return;
  }
  materialLoading.value = true;
  try {
    const result = await aiApi.reviewMaterials(material.value.assetNo, {
      action,
      note: note || undefined,
    });
    material.value = { ...material.value, status: result.status, items: result.items };
    ElMessage.success(action === 'ADOPT' ? '整份物料已确认' : '整份物料已驳回');
  } finally {
    materialLoading.value = false;
  }
}

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  const [themeList, roomList, staffList, configData] = await Promise.all([
    shopsApi.themes(shopId),
    shopsApi.rooms(shopId),
    shopsApi.staff(shopId),
    shopsApi.config(shopId),
    loadAiSettings(),
  ]);
  themes.value = themeList;
  rooms.value = roomList;
  staff.value = staffList;
  config.value = configData;
  Object.assign(form, {
    depositRate: Math.round(configData.rule.depositRate * 100),
    minDepositPerPerson: configData.rule.minDepositPerPerson / 100,
    groupDeadlineMinutes: configData.rule.groupDeadlineMinutes,
    payTimeoutMinutes: configData.rule.payTimeoutMinutes,
    rescheduleLimitMinutes: configData.rule.rescheduleLimitMinutes,
    checkinEarlyMinutes: configData.rule.checkinEarlyMinutes,
    checkinLateMinutes: configData.rule.checkinLateMinutes,
    defaultBufferMin: configData.rule.defaultBufferMin,
    overtimeUnitPrice: configData.rule.overtimeUnitPrice / 100,
    dailyOfferEnabled: configData.rule.dailyOfferEnabled,
    promoMinPriceRatio: Math.round(configData.rule.promoMinPriceRatio * 100),
    weeklyReportEnabled: configData.rule.weeklyReportEnabled,
    costumeIncluded: configData.rule.costumeIncluded,
  });
}

async function saveRules(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  saving.value = true;
  try {
    config.value = await shopsApi.updateConfig(shopId, {
      depositRateBp: Math.round(form.depositRate * 100),
      minDepositPerPerson: Math.round(form.minDepositPerPerson * 100),
      groupDeadlineMinutes: form.groupDeadlineMinutes,
      payTimeoutMinutes: form.payTimeoutMinutes,
      rescheduleLimitMinutes: form.rescheduleLimitMinutes,
      checkinEarlyMinutes: form.checkinEarlyMinutes,
      checkinLateMinutes: form.checkinLateMinutes,
      defaultBufferMin: form.defaultBufferMin,
      overtimeUnitPrice: Math.round(form.overtimeUnitPrice * 100),
      dailyOfferEnabled: form.dailyOfferEnabled,
      promoMinPriceRatioBp: Math.round(form.promoMinPriceRatio * 100),
      weeklyReportEnabled: form.weeklyReportEnabled,
      costumeIncluded: form.costumeIncluded,
    });
    ElMessage.success('规则已保存，后续新建场次即时生效');
  } finally {
    saving.value = false;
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
        <div class="page-title">基础配置</div>
        <div class="page-sub">
          {{ config?.shop.name }} · 主题与场地可在线新建/编辑，提交后由平台审核
        </div>
      </div>
    </div>

    <div class="card">
      <el-tabs v-model="activeTab">
        <el-tab-pane label="主题" name="themes">
          <div class="ai-scope">
            <div>
              <div class="strong">门店 AI 能力</div>
              <div class="small muted">
                关闭后小程序与门店端的 AI 入口全部隐藏，服务端直接拒绝（422）；主题可单独灰度。
              </div>
            </div>
            <el-switch
              :model-value="shopAiEnabled"
              :loading="aiSettingsSaving"
              :disabled="!canEdit()"
              @change="(value) => toggleShopAi(Boolean(value))"
            />
          </div>
          <div class="toolbar theme-toolbar">
            <el-button type="primary" size="small" :disabled="!canEdit()" @click="openThemeCreate">
              新建主题
            </el-button>
            <span class="small muted">
              新建为草稿；提交审核通过后才对玩家展示。已上架主题编辑保存会触发复审，不中断售卖。
            </span>
          </div>
          <el-table :data="themes" size="small" empty-text="暂无主题">
            <el-table-column label="封面" width="64">
              <template #default="{ row }">
                <MediaThumb :src="row.coverUrl" :name="row.name" :width="40" :height="56" />
              </template>
            </el-table-column>
            <el-table-column label="主题" min-width="170">
              <template #default="{ row }">
                <div class="strong">{{ row.name }}</div>
                <div class="small muted">{{ THEME_TYPE_LABELS[row.type] ?? row.type }}</div>
                <div v-if="themeTags(row as Theme).length" class="theme-tags">
                  <span v-for="tag in themeTags(row as Theme)" :key="tag" class="role-chip">{{ tag }}</span>
                </div>
                <div v-if="themeSelling(row as Theme)" class="theme-selling">
                  {{ themeSelling(row as Theme) }}
                </div>
              </template>
            </el-table-column>
            <el-table-column label="时长 / 缓冲" width="96">
              <template #default="{ row }">{{ row.durationMin }}′ / {{ row.bufferMin }}′</template>
            </el-table-column>
            <el-table-column label="人数" width="80">
              <template #default="{ row }">{{ row.minPlayers }}-{{ row.maxPlayers }}</template>
            </el-table-column>
            <el-table-column label="包场 / 人均" width="118">
              <template #default="{ row }">
                {{ money(row.pricePackage) }} / {{ money(row.priceSeat) }}
              </template>
            </el-table-column>
            <el-table-column label="人员需求" min-width="110">
              <template #default="{ row }">
                <span v-for="role in row.roles" :key="role.roleType + role.difficulty" class="role-chip">
                  {{ ROLE_TYPE_LABELS[role.roleType] ?? role.roleType }}×{{ role.count }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="88">
              <template #default="{ row }">
                <el-tag size="small" :type="row.status === 'ACTIVE' ? 'success' : 'info'">
                  {{ row.status === 'ACTIVE' ? '在售' : '停售' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="审核" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="reviewStatusMeta(row as Theme).type">
                  {{ reviewStatusMeta(row as Theme).label }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="素材包" width="82" fixed="right">
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  :disabled="!canEdit()"
                  :title="canEdit() ? '查看并下载封面 / 剧照 / 立绘 / 服装参考' : '仅店长可下载素材包'"
                  @click="openAssetPack(row as Theme)"
                >
                  下载
                </el-button>
              </template>
            </el-table-column>
            <el-table-column label="AI 物料" width="132" fixed="right">
              <template #default="{ row }">
                <div class="ai-cell">
                  <el-switch
                    :model-value="themeAiEnabled(row.id)"
                    size="small"
                    :disabled="!canEdit() || !shopAiEnabled || aiSettingsSaving"
                    @change="(value) => toggleThemeAi(row as Theme, Boolean(value))"
                  />
                  <el-button
                    v-if="shopAiEnabled && themeAiEnabled(row.id)"
                    link
                    type="primary"
                    size="small"
                    @click="openMaterials(row as Theme)"
                  >
                    物料
                  </el-button>
                  <span v-else class="small muted">入口隐藏</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="审核操作" width="160" fixed="right">
              <template #default="{ row }">
                <div class="row-actions">
                  <el-button link type="primary" size="small" :disabled="!canEdit()" @click="openThemeEdit(row as Theme)">
                    编辑
                  </el-button>
                  <el-button link size="small" :disabled="!canEdit()" @click="openPrecheck(row as Theme)">
                    合规预检
                  </el-button>
                  <el-button
                    link
                    size="small"
                    :disabled="!canEdit() || !['DRAFT', 'REJECTED'].includes(row.reviewStatus)"
                    @click="openSubmit(row as Theme)"
                  >
                    提交审核
                  </el-button>
                </div>
              </template>
            </el-table-column>
          </el-table>
          <div class="hint-bar mt">
            主题与场地由门店在线维护；AI-07 物料在抽屉内生成并人工确认，AI-08 预检仅辅助审核、不阻断提交。
          </div>
        </el-tab-pane>

        <el-tab-pane label="场地" name="rooms">
          <div class="toolbar theme-toolbar">
            <el-button type="primary" size="small" :disabled="!canEdit()" @click="openRoomCreate">
              新建场地
            </el-button>
            <span class="small muted">保存后可在排期页立即建场；使用中/复位中由现场流程驱动。</span>
          </div>
          <el-table :data="rooms" size="small" empty-text="暂无场地">
            <el-table-column prop="name" label="场地" min-width="140" />
            <el-table-column prop="capacity" label="容量" width="80" />
            <el-table-column label="复位缓冲" width="100">
              <template #default="{ row }">{{ row.bufferMin }} 分钟</template>
            </el-table-column>
            <el-table-column label="可承载主题" min-width="160">
              <template #default="{ row }">
                <span v-for="id in row.themeIds" :key="id" class="role-chip">
                  {{ themes.find((theme) => theme.id === id)?.name ?? id }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="92">
              <template #default="{ row }">
                <el-tag size="small" :type="row.status === 'IDLE' ? 'success' : 'warning'">
                  {{ row.status === 'IDLE' ? '空闲' : row.status === 'OCCUPIED' ? '使用中' : row.status === 'RESETTING' ? '复位中' : '维护中' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="76" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" size="small" :disabled="!canEdit()" @click="openRoomEdit(row as Room)">
                  编辑
                </el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="人员" name="staff">
          <el-table :data="staff" size="small" empty-text="暂无人员">
            <el-table-column prop="name" label="姓名" width="110" />
            <el-table-column label="用工" width="80">
              <template #default="{ row }">{{ row.employmentType === 'FULL' ? '全职' : '兼职' }}</template>
            </el-table-column>
            <el-table-column label="技能" min-width="180">
              <template #default="{ row }">
                <span v-for="(role, index) in row.roleTypes" :key="index" class="role-chip">
                  {{ ROLE_TYPE_LABELS[role] ?? role }}
                </span>
                <span v-if="!row.roleTypes.length" class="small muted">未登记</span>
              </template>
            </el-table-column>
            <el-table-column label="每场费用" width="110">
              <template #default="{ row }">{{ money(row.perShowFee ?? 0) }}</template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="row.status === 'ACTIVE' ? 'success' : 'info'">
                  {{ row.status === 'ACTIVE' ? '在职' : '停用' }}
                </el-tag>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="规则" name="rules">
          <el-form label-width="150px" label-position="left" class="rule-form" :disabled="!canEdit()">
            <el-form-item label="定金比例（%）">
              <el-input-number v-model="form.depositRate" :min="0" :max="100" />
              <span class="small muted ml">订单金额 × 比例，向上取整到元</span>
            </el-form-item>
            <el-form-item label="定金下限（元/人）">
              <el-input-number v-model="form.minDepositPerPerson" :min="0" :step="10" />
            </el-form-item>
            <el-form-item label="拼场截止（分钟）">
              <el-input-number v-model="form.groupDeadlineMinutes" :min="0" :max="1440" :step="30" />
              <span class="small muted ml">开场前多久关闭拼场</span>
            </el-form-item>
            <el-form-item label="支付超时（分钟）">
              <el-input-number v-model="form.payTimeoutMinutes" :min="1" :max="120" />
            </el-form-item>
            <el-form-item label="自助取消/改签截止">
              <el-input-number v-model="form.rescheduleLimitMinutes" :min="0" :max="1440" :step="30" />
              <span class="small muted ml">开场前分钟数，V1 固定每人限改签 1 次</span>
            </el-form-item>
            <el-form-item label="核销时间窗">
              <div class="row-line">
                开场前
                <el-input-number v-model="form.checkinEarlyMinutes" :min="0" :max="240" :step="5" />
                至开场后
                <el-input-number v-model="form.checkinLateMinutes" :min="0" :max="240" :step="5" />
                分钟
              </div>
            </el-form-item>
            <el-form-item label="默认复位缓冲（分钟）">
              <el-input-number v-model="form.defaultBufferMin" :min="0" :max="120" :step="5" />
            </el-form-item>
            <el-form-item label="今日可约">
              <el-switch v-model="form.dailyOfferEnabled" />
              <span class="small muted ml">
                关闭后玩家端入口隐藏，服务端同时拒绝放量、特价与推送
              </span>
            </el-form-item>
            <el-form-item label="特价下限（%）">
              <el-input-number v-model="form.promoMinPriceRatio" :min="0" :max="100" :step="5" />
              <span class="small muted ml">特价不得低于原价的该比例（PS-30 最低价保护）</span>
            </el-form-item>
            <el-form-item label="经营周报推送">
              <el-switch v-model="form.weeklyReportEnabled" />
              <span class="small muted ml">关闭后周报页仍可查看，推送接口返回 422</span>
            </el-form-item>
            <el-form-item label="基础换装含票价">
              <el-switch v-model="form.costumeIncluded" />
              <span class="small muted ml">
                开启后玩家端才显示「含服装」；默认关闭，服装与到店加价只在角色详情展示
              </span>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :loading="saving" :disabled="!canEdit()" @click="saveRules">
                保存规则
              </el-button>
              <span v-if="!canEdit()" class="small muted ml">仅店长可修改规则</span>
            </el-form-item>
          </el-form>
        </el-tab-pane>

        <el-tab-pane label="加购与服务" name="addons">
          <AddonServicePanel
            v-if="activeTab === 'addons'"
            :shop-id="shopStore.activeShopId"
            :can-edit="canEdit() === true"
          />
        </el-tab-pane>

        <el-tab-pane label="导入" name="imports">
          <ImportWizard v-if="activeTab === 'imports'" />
        </el-tab-pane>

        <el-tab-pane label="通知" name="notifications">
          <SubscriptionPanel v-if="activeTab === 'notifications'" />
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- AI-07 物料生成抽屉（PS-34） -->
    <el-drawer
      v-model="materialOpen"
      size="760px"
      :title="`AI 物料 · ${materialTheme?.name ?? ''}`"
      destroy-on-close
    >
      <div class="drawer-head">
        <div class="small muted">
          AI-07 角色卡 / 线索卡 / DM 手册 · 生成即草稿，必须人工确认后才可打印或开局
        </div>
        <div v-if="materialDraft" class="ai-meta">
          <el-tag
            size="small"
            :type="materialDraft.status === 'ADOPTED' ? 'success' : materialDraft.status === 'DISCARDED' ? 'info' : 'warning'"
          >
            {{ materialStatusText }}
          </el-tag>
          <span>v{{ materialDraft.versionNo }}</span>
          <span>{{ materialDraft.model }}</span>
          <span>{{ materialDraft.promptVersion }}</span>
          <span>request {{ materialDraft.requestId }}</span>
        </div>
      </div>

      <div class="ai-generate">
        <span class="small muted">人数</span>
        <el-input-number v-model="materialForm.players" :min="1" :max="30" size="small" />
        <span class="small muted">时长</span>
        <el-input-number v-model="materialForm.durationMin" :min="30" :max="300" :step="15" size="small" />
        <el-button type="primary" size="small" :loading="materialLoading" @click="generateMaterials">
          {{ materialDraft ? '重新生成' : '生成物料' }}
        </el-button>
        <span class="small muted">每次生成新增版本，旧版本保留可对比</span>
      </div>

      <el-tabs v-if="materialDraft" v-model="materialTab">
        <el-tab-pane
          v-for="tab in MATERIAL_TABS"
          :key="tab.key"
          :label="`${tab.label} ${materialItems(tab.key).length}`"
          :name="tab.key"
        >
          <div v-if="!materialItems(tab.key).length" class="ai-empty">该分类暂无内容</div>
          <div v-for="item in materialItems(tab.key)" :key="item.id" class="material-item">
            <div class="material-item__head">
              <div class="strong">{{ item.title }}</div>
              <el-tag size="small" :type="itemStatus(item.status).type">
                {{ itemStatus(item.status).label }}
              </el-tag>
            </div>
            <div class="material-item__text">{{ item.contentRevised || item.content }}</div>
            <div class="material-item__foot">
              <span v-if="item.actNo" class="small muted">第 {{ item.actNo }} 幕</span>
              <div class="grow" />
              <el-button
                v-if="canReview && item.status !== 'ADOPTED'"
                link
                type="primary"
                size="small"
                @click="reviewItem(item, 'ADOPT')"
              >
                采用
              </el-button>
              <el-button
                v-if="canReview && item.status !== 'DISCARDED'"
                link
                type="danger"
                size="small"
                @click="reviewItem(item, 'DISCARD')"
              >
                驳回
              </el-button>
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>
      <div v-else-if="!materialLoading" class="ai-empty">还没有物料草稿，点击「生成物料」开始</div>

      <div v-if="materialDraft" class="ai-footer">
        <span class="small muted">共 {{ materialDraft.items.length }} 条 · 确认后写入 adopted_by / adopted_at 与审计</span>
        <div class="grow" />
        <el-button size="small" :disabled="!canReview" @click="reviewAll('DISCARD')">全部驳回</el-button>
        <el-button type="primary" size="small" :disabled="!canReview" @click="reviewAll('ADOPT')">
          全部采用
        </el-button>
      </div>
      <div v-if="!canReview" class="hint-bar">仅店长可确认或驳回，前台与 DM 可查看草稿</div>
    </el-drawer>

    <!-- B2.5 块④：主题 / 场地表单、AI-08 预检与提交审核 -->
    <ThemeFormDrawer
      v-model="themeDrawerOpen"
      :shop-id="shopStore.activeShopId"
      :theme-id="editingThemeId"
      @saved="reloadThemes"
    />
    <RoomFormDrawer
      v-model="roomDrawerOpen"
      :shop-id="shopStore.activeShopId"
      :room="editingRoom"
      @saved="reloadRooms"
    />
    <PrecheckPanel
      v-model="precheckOpen"
      :theme-id="precheckTheme?.id ?? null"
      :theme-name="precheckTheme?.name"
    />
    <SubmitReviewDialog
      v-model="submitOpen"
      :theme="submitTheme"
      @submitted="reloadThemes"
    />
    <ThemeAssetPackDrawer
      v-model="assetPackOpen"
      :theme-id="assetPackTheme?.id ?? null"
      :theme-name="assetPackTheme?.name"
      @edit="editFromAssetPack"
    />
  </div>
</template>

<style scoped>
.role-chip {
  display: inline-block;
  margin: 1px 4px 1px 0;
  padding: 0 6px;
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--ink-2);
  font-size: 10.5px;
}

.theme-tags {
  margin-top: 3px;
}

.theme-selling {
  margin-top: 2px;
  color: var(--ink-3);
  font-size: 10.5px;
  line-height: 1.5;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.rule-form {
  max-width: 720px;
}

.theme-toolbar {
  margin-bottom: 8px;
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-wrap: wrap;
}

.ai-scope {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 10px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel-2);
}

.ai-cell {
  display: flex;
  align-items: center;
  gap: 4px;
}

.mt {
  margin-top: 10px;
}

.ml {
  margin-left: 8px;
}

.grow {
  flex: 1;
}

.drawer-head {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
}

.ai-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  color: var(--ink-3);
  font-size: 11px;
}

.ai-generate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin: 12px 0;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel-2);
}

.material-item {
  margin-bottom: 10px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}

.material-item__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.material-item__text {
  margin-top: 6px;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.material-item__foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.ai-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.ai-empty {
  padding: 24px 0;
  color: var(--ink-3);
  font-size: 12px;
  text-align: center;
}

.compliance-input {
  margin-top: 10px;
}

.compliance-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}

.compliance-body {
  margin-top: 12px;
}

.compliance-overall {
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-2);
}

.compliance-overall.is-pass {
  border-color: rgba(63, 209, 180, 0.4);
  background: rgba(63, 209, 180, 0.08);
}

.compliance-overall.is-review {
  border-color: rgba(217, 182, 120, 0.45);
  background: rgba(217, 182, 120, 0.08);
}

.compliance-overall.is-reject {
  border-color: rgba(226, 108, 108, 0.45);
  background: rgba(226, 108, 108, 0.08);
}

.check-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin: 10px 0;
}

.check-card {
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}

.check-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.record-list {
  margin-top: 14px;
}

.section-title {
  margin-bottom: 6px;
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
}
</style>
