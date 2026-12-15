<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { shopsApi, type ShopConfig } from '@/api/shops';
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
});

const canEdit = () => auth.user?.roles.includes('SHOP_MANAGER');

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
          {{ config?.shop.name }} · 主题、场地与人员由 V1 种子数据维护，规则可在线调整
        </div>
      </div>
    </div>

    <div class="card">
      <el-tabs v-model="activeTab">
        <el-tab-pane label="主题" name="themes">
          <el-table :data="themes" size="small" empty-text="暂无主题">
            <el-table-column label="主题" min-width="150">
              <template #default="{ row }">
                <div class="strong">{{ row.name }}</div>
                <div class="small muted">{{ THEME_TYPE_LABELS[row.type] ?? row.type }}</div>
              </template>
            </el-table-column>
            <el-table-column label="时长 / 缓冲" width="110">
              <template #default="{ row }">{{ row.durationMin }}′ / {{ row.bufferMin }}′</template>
            </el-table-column>
            <el-table-column label="人数" width="80">
              <template #default="{ row }">{{ row.minPlayers }}-{{ row.maxPlayers }}</template>
            </el-table-column>
            <el-table-column label="包场 / 人均" width="140">
              <template #default="{ row }">
                {{ money(row.pricePackage) }} / {{ money(row.priceSeat) }}
              </template>
            </el-table-column>
            <el-table-column label="人员需求" min-width="150">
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
          </el-table>
          <div class="hint-bar mt">
            V1 主题编辑为只读展示：新增 / 修改主题请通过 DBA 脚本或 V1.5 配置页维护，避免与备案信息不一致。
          </div>
        </el-tab-pane>

        <el-tab-pane label="场地" name="rooms">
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
            <el-form-item>
              <el-button type="primary" :loading="saving" :disabled="!canEdit()" @click="saveRules">
                保存规则
              </el-button>
              <span v-if="!canEdit()" class="small muted ml">仅店长可修改规则</span>
            </el-form-item>
          </el-form>
        </el-tab-pane>
      </el-tabs>
    </div>
  </div>
</template>

<style scoped>
.role-chip {
  display: inline-block;
  margin: 1px 4px 1px 0;
  padding: 0 6px;
  border-radius: 99px;
  background: var(--sh-panel-2);
  color: var(--sh-text-2);
  font-size: 10.5px;
}

.rule-form {
  max-width: 720px;
}

.mt {
  margin-top: 10px;
}

.ml {
  margin-left: 8px;
}
</style>
