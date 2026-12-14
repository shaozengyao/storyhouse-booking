<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, type FormInstance, type FormRules } from 'element-plus';
import { ArrowRight, Iphone, Lock } from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const formRef = ref<FormInstance>();
const form = reactive({
  phone: '13800000000',
  code: '',
});

const rules: FormRules<typeof form> = {
  phone: [
    { required: true, message: '请输入手机号', trigger: 'blur' },
    { pattern: /^1[3-9]\d{9}$/, message: '手机号格式不正确', trigger: 'blur' },
  ],
  code: [
    { required: true, message: '请输入验证码', trigger: 'blur' },
    { pattern: /^\d{4,6}$/, message: '验证码为 4-6 位数字', trigger: 'blur' },
  ],
};

async function submit(): Promise<void> {
  if (!formRef.value) {
    return;
  }

  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) {
    return;
  }

  try {
    await auth.login({ ...form });
    ElMessage.success('登录成功');
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/dashboard';
    await router.replace(redirect);
  } catch {
    // 错误提示由 HTTP 拦截器统一处理
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <section class="intro">
        <div class="brand">
          <span class="logo">S</span>
          <span>StoryHouse</span>
        </div>
        <h1>让每一场戏<br />都排得明白</h1>
        <p class="lead">沉浸式场馆的档期预约与协作平台。排期、拼场、派单、现场检查，一套流程跑完。</p>
        <ul class="points">
          <li><span class="dot" />场次级排程，房间与人员冲突一眼可见</li>
          <li><span class="dot" />拼场进度与到期自动流局，减少人工催问</li>
          <li><span class="dot" />开场 / 复位检查留痕，核销不重复</li>
        </ul>
        <div class="version">V1 技术骨架 · 门店端</div>
      </section>

      <section class="form-panel">
        <header class="form-head">
          <h2>登录门店工作台</h2>
          <p>使用手机号与验证码登录</p>
        </header>

        <el-form
          ref="formRef"
          :model="form"
          :rules="rules"
          label-position="top"
          size="large"
          @submit.prevent="submit"
        >
          <el-form-item label="手机号" prop="phone">
            <el-input v-model="form.phone" placeholder="请输入 11 位手机号" maxlength="11">
              <template #prefix><el-icon><Iphone /></el-icon></template>
            </el-input>
          </el-form-item>

          <el-form-item label="验证码" prop="code">
            <el-input
              v-model="form.code"
              placeholder="请输入验证码"
              maxlength="6"
              @keyup.enter="submit"
            >
              <template #prefix><el-icon><Lock /></el-icon></template>
            </el-input>
          </el-form-item>

          <el-button type="primary" class="submit" :loading="auth.loading" @click="submit">
            登录
            <el-icon class="submit-icon"><ArrowRight /></el-icon>
          </el-button>
        </el-form>

        <div class="demo-hint">
          <span class="tag">联调提示</span>
          <span>演示验证码固定为 <b class="mono">123456</b>，账号为演示店长。</span>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: 24px;
  background:
    radial-gradient(1200px 500px at 8% -10%, #dff0ec 0%, transparent 60%),
    radial-gradient(900px 420px at 100% 0%, #eaf3ef 0%, transparent 55%),
    var(--sh-bg);
}

.login-card {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(360px, 420px);
  width: 100%;
  max-width: 960px;
  overflow: hidden;
  background: #fff;
  border: 1px solid var(--sh-line);
  border-radius: 14px;
  box-shadow: var(--sh-shadow);
}

.intro {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 40px 38px;
  background:
    linear-gradient(160deg, rgba(15, 118, 110, 0.06), rgba(34, 166, 153, 0.02) 46%, transparent),
    var(--sh-panel-2);
  border-right: 1px solid var(--sh-line-2);
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--sh-text);
  font-weight: 700;
  letter-spacing: 0.2px;
}

.logo {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background: linear-gradient(135deg, var(--sh-primary), #22a699);
  color: #fff;
  font-size: 13px;
  font-weight: 800;
}

.intro h1 {
  margin-top: 6px;
  font-size: 28px;
  line-height: 1.35;
  letter-spacing: -0.4px;
}

.lead {
  max-width: 40ch;
  color: var(--sh-muted);
  font-size: 13px;
  line-height: 1.75;
}

.points {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  color: #374151;
  font-size: 12.5px;
}

.points li {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--sh-primary);
  flex-shrink: 0;
}

.version {
  margin-top: auto;
  color: var(--sh-muted);
  font-size: 11px;
}

.form-panel {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 20px;
  padding: 38px 34px;
  background: #fff;
}

.form-head h2 {
  font-size: 19px;
  letter-spacing: -0.2px;
}

.form-head p {
  margin-top: 4px;
  color: var(--sh-muted);
  font-size: 12px;
}

.submit {
  width: 100%;
  margin-top: 4px;
}

.submit-icon {
  margin-left: 4px;
}

.demo-hint {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid #d6ebe6;
  border-radius: 7px;
  background: var(--sh-soft-2);
  color: #315e58;
  font-size: 11.5px;
  line-height: 1.6;
}

.tag {
  flex-shrink: 0;
  padding: 0 6px;
  border: 1px solid #bfe3dc;
  border-radius: 99px;
  background: var(--sh-soft);
  color: var(--sh-primary);
  font-size: 10px;
  line-height: 18px;
}

b.mono {
  font-weight: 600;
}

@media (max-width: 860px) {
  .login-card {
    grid-template-columns: 1fr;
  }

  .intro {
    padding: 26px 24px;
    border-right: none;
    border-bottom: 1px solid var(--sh-line-2);
  }

  .intro h1 {
    font-size: 23px;
  }

  .points,
  .lead {
    display: none;
  }

  .form-panel {
    padding: 26px 22px 30px;
  }
}
</style>
