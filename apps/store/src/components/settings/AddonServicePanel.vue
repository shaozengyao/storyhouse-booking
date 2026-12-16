<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  addonsApi,
  type AddonConfigResult,
  type AddonLimit,
  type SaveAddonConfigPayload,
} from '@/api/addons';
import { money } from '@/utils/format';

const props = defineProps<{ shopId: string; canEdit: boolean }>();

interface SkuDraft {
  id?: string;
  name: string;
  skuType: string;
  themeId: string | null;
  subtitle: string;
  priceYuan: number;
  depositYuan: number;
  durationMin: number;
  capacityPerSlot: number;
  resourceType: string | null;
  refundRuleCode: string;
  leadMinutes: number;
  sizesText: string;
  photosIncluded: number;
  status: 'ONLINE' | 'OFFLINE';
}

interface ResourceDraft {
  id?: string;
  resourceType: string;
  name: string;
  capacity: number;
  status: 'ACTIVE' | 'INACTIVE';
}

const loading = ref(false);
const saving = ref(false);
const error = ref('');
const config = ref<AddonConfigResult | null>(null);
const skus = ref<SkuDraft[]>([]);
const resources = ref<ResourceDraft[]>([]);
/** B2.7-3 线上预订开关：只做预订、到店付款；不接线上预付 */
const onlineEnabled = ref(false);

const skuTypes = computed(() => config.value?.meta.skuTypes ?? []);
const resourceTypes = computed(() => config.value?.meta.resourceTypes ?? []);
const refundRules = computed(() => config.value?.meta.refundRules ?? []);
const themes = computed(() => config.value?.themes ?? []);
const limits = computed<AddonLimit[]>(() => config.value?.limits ?? []);

function toYuan(fen: number): number {
  return Number(((Number(fen) || 0) / 100).toFixed(2));
}

function toFen(yuan: number): number {
  return Math.round((Number(yuan) || 0) * 100);
}

function applyConfig(data: AddonConfigResult): void {
  config.value = data;
  onlineEnabled.value = data.onlinePurchaseEnabled === true;
  skus.value = data.skus.map((sku) => ({
    id: sku.id,
    name: sku.name,
    skuType: sku.skuType,
    themeId: sku.themeId,
    subtitle: sku.subtitle,
    priceYuan: toYuan(sku.price),
    depositYuan: toYuan(sku.depositAmount),
    durationMin: sku.durationMin,
    capacityPerSlot: sku.capacityPerSlot,
    resourceType: sku.resourceType,
    refundRuleCode: sku.refundRuleCode,
    leadMinutes: sku.leadMinutes,
    sizesText: sku.sizes.join('/'),
    photosIncluded: sku.photosIncluded,
    status: sku.status === 'OFFLINE' ? 'OFFLINE' : 'ONLINE',
  }));
  resources.value = data.resources.map((item) => ({
    id: item.id,
    resourceType: item.resourceType,
    name: item.name,
    capacity: item.capacity,
    status: item.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
  }));
}

async function load(): Promise<void> {
  if (!props.shopId) return;
  loading.value = true;
  error.value = '';
  try {
    applyConfig(await addonsApi.config(props.shopId));
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function addSku(): void {
  skus.value.push({
    name: '',
    skuType: 'MAKEUP_LIGHT',
    themeId: null,
    subtitle: '',
    priceYuan: 0,
    depositYuan: 0,
    durationMin: 30,
    capacityPerSlot: 1,
    resourceType: 'MAKEUP_CHAIR',
    refundRuleCode: 'R_24H',
    leadMinutes: 45,
    sizesText: '',
    photosIncluded: 0,
    status: 'ONLINE',
  });
}

/** 移除 = 从提交列表中拿掉，服务端按「未提交即下架」处理，不物理删除 */
function removeSku(index: number): void {
  skus.value.splice(index, 1);
}

function addResource(): void {
  resources.value.push({
    resourceType: 'MAKEUP_CHAIR',
    name: '',
    capacity: 1,
    status: 'ACTIVE',
  });
}

function removeResource(index: number): void {
  resources.value.splice(index, 1);
}

/** 资源类型默认值跟着服务类型走，避免门店漏配资源位 */
function syncResourceType(sku: SkuDraft): void {
  if (!sku.resourceType) {
    sku.resourceType = sku.skuType.startsWith('MAKEUP')
      ? 'MAKEUP_CHAIR'
      : sku.skuType === 'PHOTO_SHOOT'
        ? 'PHOTOGRAPHER'
        : null;
  }
  if (sku.durationMin <= 0) sku.durationMin = 30;
}

async function save(): Promise<void> {
  const blank = skus.value.find((sku) => sku.status === 'ONLINE' && !sku.name.trim());
  if (blank) {
    ElMessage.warning('请填写加购项名称');
    return;
  }
  const blankResource = resources.value.find(
    (item) => item.status === 'ACTIVE' && !item.name.trim(),
  );
  if (blankResource) {
    ElMessage.warning('请填写资源位名称');
    return;
  }
  saving.value = true;
  try {
    const payload: SaveAddonConfigPayload = {
      shopId: props.shopId,
      addonOnlineEnabled: onlineEnabled.value,
      skus: skus.value.map((sku, index) => ({
        id: sku.id,
        name: sku.name.trim(),
        skuType: sku.skuType,
        themeId: sku.themeId ?? null,
        subtitle: sku.subtitle.trim(),
        price: toFen(sku.priceYuan),
        depositAmount: toFen(sku.depositYuan),
        durationMin: sku.durationMin,
        capacityPerSlot: sku.capacityPerSlot,
        resourceType: sku.resourceType,
        refundRuleCode: sku.refundRuleCode,
        leadMinutes: sku.leadMinutes,
        sizes: sku.sizesText
          .split('/')
          .map((item) => item.trim())
          .filter(Boolean),
        photosIncluded: sku.photosIncluded,
        status: sku.status,
        sortNo: index,
      })),
      resources: resources.value.map((item, index) => ({
        id: item.id,
        resourceType: item.resourceType,
        name: item.name.trim(),
        capacity: item.capacity,
        status: item.status,
        sortNo: index,
      })),
    };
    applyConfig(await addonsApi.save(payload));
    ElMessage.success('加购服务已保存，玩家端 5 分钟内生效');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="addon-config">
    <div class="hint-bar">
      加购项支持「到店加购 +
      收银台收款」与「玩家线上预订、到店付款」两条路径：线上只占容量、不预付，
      门店确认后转为待收款；下架用开关，不删除历史；同类型每场容量之和不得超过资源位上限。
    </div>
    <div v-if="config" class="switch-line">
      <span class="switch-line__label">线上预订加购</span>
      <el-switch
        v-model="onlineEnabled"
        size="small"
        :disabled="!canEdit"
        active-text="开启"
        inactive-text="关闭"
      />
      <span class="small muted">
        {{
          canEdit
            ? '开启后玩家可在主题/场次/下单/订单详情在线预订，到店付款；平台不代收、不做线上预付'
            : '仅店长可修改线上预订开关'
        }}
      </span>
    </div>

    <div v-if="loading" class="empty">加载中…</div>
    <div v-else-if="error" class="empty error-text">{{ error }}</div>
    <template v-else>
      <div class="section-head">
        <div>
          <div class="strong">资源位</div>
          <div class="small muted">
            化妆位每场每工位 2 人次、摄影位每 30 分钟 1 单、换装间每场每间 2 人次
          </div>
        </div>
        <el-button size="small" :disabled="!canEdit" @click="addResource">新增资源位</el-button>
      </div>
      <el-table :data="resources" size="small" empty-text="尚未配置资源位">
        <el-table-column label="类型" width="130">
          <template #default="{ row }">
            <el-select v-model="row.resourceType" size="small" :disabled="!canEdit">
              <el-option
                v-for="item in resourceTypes"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="名称" min-width="140">
          <template #default="{ row }">
            <el-input v-model="row.name" size="small" maxlength="30" :disabled="!canEdit" />
          </template>
        </el-table-column>
        <el-table-column label="数量" width="100">
          <template #default="{ row }">
            <el-input-number
              v-model="row.capacity"
              size="small"
              :min="1"
              :max="20"
              :disabled="!canEdit"
            />
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-switch
              v-model="row.status"
              active-value="ACTIVE"
              inactive-value="INACTIVE"
              :disabled="!canEdit"
            />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="80">
          <template #default="{ $index }">
            <el-button
              link
              type="danger"
              size="small"
              :disabled="!canEdit"
              @click="removeResource($index)"
            >
              移除
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="limit-line">
        <span
          v-for="item in limits"
          :key="item.resourceType"
          class="limit-chip"
          :class="{ over: item.overflow }"
        >
          {{ item.label }}：资源上限 {{ item.limit }} · 已配置 {{ item.used
          }}{{ item.overflow ? '（超出，需调整）' : '' }}
        </span>
      </div>

      <div class="section-head mt">
        <div>
          <div class="strong">加购服务项</div>
          <div class="small muted">
            价格单位元；容量 0 表示本场不开放。退款规则只落口径，退款执行在 B2.7-2。
          </div>
        </div>
        <el-button size="small" :disabled="!canEdit" @click="addSku">新增服务项</el-button>
      </div>
      <el-table :data="skus" size="small" empty-text="尚未配置加购服务">
        <el-table-column label="名称" min-width="160">
          <template #default="{ row }">
            <el-input
              v-model="row.name"
              size="small"
              maxlength="30"
              placeholder="玩家可见名称"
              :disabled="!canEdit"
            />
            <el-input
              v-model="row.subtitle"
              size="small"
              maxlength="40"
              placeholder="一句价值说明（≤14 字最佳）"
              class="sub-input"
              :disabled="!canEdit"
            />
          </template>
        </el-table-column>
        <el-table-column label="类型" width="128">
          <template #default="{ row }">
            <el-select
              v-model="row.skuType"
              size="small"
              :disabled="!canEdit"
              @change="syncResourceType(row as SkuDraft)"
            >
              <el-option
                v-for="item in skuTypes"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="价格 / 押金" width="150">
          <template #default="{ row }">
            <el-input-number
              v-model="row.priceYuan"
              size="small"
              :min="0"
              :precision="2"
              :step="10"
              controls-position="right"
              :disabled="!canEdit"
            />
            <el-input-number
              v-model="row.depositYuan"
              size="small"
              :min="0"
              :precision="2"
              :step="50"
              controls-position="right"
              class="sub-input"
              :disabled="!canEdit"
            />
          </template>
        </el-table-column>
        <el-table-column label="时长′" width="96">
          <template #default="{ row }">
            <el-input-number
              v-model="row.durationMin"
              size="small"
              :min="0"
              :max="600"
              :step="5"
              :disabled="!canEdit"
            />
          </template>
        </el-table-column>
        <el-table-column label="每场容量" width="104">
          <template #default="{ row }">
            <el-input-number
              v-model="row.capacityPerSlot"
              size="small"
              :min="0"
              :max="99"
              :disabled="!canEdit"
            />
          </template>
        </el-table-column>
        <el-table-column label="资源位" width="120">
          <template #default="{ row }">
            <el-select
              v-model="row.resourceType"
              size="small"
              clearable
              placeholder="不占资源"
              :disabled="!canEdit"
            >
              <el-option
                v-for="item in resourceTypes"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="退款规则" width="170">
          <template #default="{ row }">
            <el-select v-model="row.refundRuleCode" size="small" :disabled="!canEdit">
              <el-option
                v-for="item in refundRules"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="适用主题" width="130">
          <template #default="{ row }">
            <el-select
              v-model="row.themeId"
              size="small"
              clearable
              placeholder="全店通用"
              :disabled="!canEdit"
            >
              <el-option
                v-for="theme in themes"
                :key="theme.id"
                :label="theme.name"
                :value="theme.id"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="上架" width="80">
          <template #default="{ row }">
            <el-switch
              v-model="row.status"
              active-value="ONLINE"
              inactive-value="OFFLINE"
              :disabled="!canEdit"
            />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="72" fixed="right">
          <template #default="{ $index }">
            <el-button
              link
              type="danger"
              size="small"
              :disabled="!canEdit"
              @click="removeSku($index)"
            >
              移除
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="foot">
        <span class="small muted">
          当前已上架 {{ skus.filter((sku) => sku.status === 'ONLINE').length }} 项 · 应收参考：{{
            money(
              skus
                .filter((sku) => sku.status === 'ONLINE')
                .reduce((sum, sku) => sum + toFen(sku.priceYuan), 0),
            )
          }}
        </span>
        <el-button type="primary" size="small" :loading="saving" :disabled="!canEdit" @click="save">
          保存加购配置
        </el-button>
      </div>
      <div v-if="!canEdit" class="small muted mt">仅店长可维护加购服务与资源配置</div>
    </template>
  </div>
</template>

<style scoped>
.addon-config {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}

.hint-bar {
  padding: 8px 10px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  color: var(--muted);
  font-size: 11.5px;
  line-height: 1.6;
}

.switch-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
}

.switch-line__label {
  font-weight: 600;
}

.limit-line {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 0;
}

.limit-chip {
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: 99px;
  color: var(--muted);
  font-size: 11px;
}

.limit-chip.over {
  border-color: var(--red);
  color: var(--red);
}

.sub-input {
  margin-top: 4px;
}

.mt {
  margin-top: 10px;
}

.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--line-2);
}

.empty {
  padding: 22px 10px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.error-text {
  color: var(--red);
}
</style>
