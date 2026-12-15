<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { subscriptionsApi, type SubscriptionSummary } from '@/api/b2';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const summary = ref<SubscriptionSummary | null>(null);
const loading = ref(false);
const testing = ref<string | null>(null);

const canTest = () => auth.user?.roles.includes('SHOP_MANAGER');

async function load(): Promise<void> {
  loading.value = true;
  try {
    summary.value = await subscriptionsApi.summary();
  } finally {
    loading.value = false;
  }
}

async function testSend(templateCode: string): Promise<void> {
  testing.value = templateCode;
  try {
    const result = await subscriptionsApi.testSend(templateCode);
    ElMessage.warning(
      result.status === 'EXTERNAL_BLOCKED'
        ? '真实订阅消息未接入（EXTERNAL_BLOCKED），已记录发送尝试，未标记为已送达'
        : `发送状态：${result.status}`,
    );
  } finally {
    testing.value = null;
  }
}

onMounted(load);
</script>

<template>
  <div v-loading="loading" class="sub-panel">
    <div class="hint-bar">
      订阅消息 3 条：拼场结果、开场前 2 小时提醒、退款结果。模板未过审、类目资质未齐备，
      真实下发统一为 <span class="strong">EXTERNAL_BLOCKED</span>；授权记录照常落库，
      站内消息不受影响。
    </div>

    <el-table :data="summary?.templates ?? []" size="small">
      <el-table-column label="模板" min-width="180">
        <template #default="{ row }">
          <div class="strong">{{ row.name }}</div>
          <div class="small muted">{{ row.code }} · {{ row.sceneCodes.join(' / ') }}</div>
        </template>
      </el-table-column>
      <el-table-column label="微信模板 ID" width="130">
        <template #default="{ row }">
          <span class="small muted">{{ row.wxTemplateId ?? '未配置' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="授权 / 拒绝 / 已用" width="160">
        <template #default="{ row }">
          <span class="small">{{ row.acceptCount ?? 0 }} / {{ row.rejectCount ?? 0 }} / {{ row.consumedCount ?? 0 }}</span>
        </template>
      </el-table-column>
      <el-table-column label="下发状态" width="150">
        <template #default>
          <el-tag size="small" type="warning">EXTERNAL_BLOCKED</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="130" fixed="right">
        <template #default="{ row }">
          <el-button
            link
            type="primary"
            size="small"
            :disabled="!canTest()"
            :loading="testing === row.code"
            @click="testSend(row.code)"
          >
            验证发送
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="small muted mt">
      拒绝授权的玩家 7 天内不再弹窗；同一玩家同一模板的授权只保留一条有效记录（去重）。
    </div>
  </div>
</template>

<style scoped>
.sub-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.mt {
  margin-top: 4px;
}
</style>
