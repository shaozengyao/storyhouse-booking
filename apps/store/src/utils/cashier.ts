import { reactive } from 'vue';

/**
 * 收银台抽屉的全局开关（顶栏常驻 / 今日看板开单 / 排期场次行共用）。
 * 页面只负责触发，抽屉实例挂在 StoreLayout 上，避免每个页面重复挂载。
 */
export const cashierState = reactive({
  open: false,
  slotId: '',
  /** 每次开单成功自增，页面可 watch 后刷新列表 */
  version: 0,
});

export function openCashier(slotId = ''): void {
  cashierState.slotId = slotId;
  cashierState.open = true;
}

export function closeCashier(): void {
  cashierState.open = false;
}

export function notifyCashierChanged(): void {
  cashierState.version += 1;
}
