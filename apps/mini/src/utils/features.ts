/**
 * 演示模式：仅本地演示打开，生产默认关闭。
 * 控制 MOCK 标识、演示二维码、动效开关等内部信息是否展示。
 */
export const isDemoMode = (value: string | undefined): boolean => value === 'true';

export const DEMO_MODE = isDemoMode(import.meta.env.VITE_DEMO_MODE);

/**
 * V1 功能开关：今日可约属于 V1.1，代码保留但默认隐藏入口。
 * 打开方式：VITE_FEATURE_DAILY_OFFERS=true
 */
export const FEATURES = {
  dailyOffers: import.meta.env.VITE_FEATURE_DAILY_OFFERS === 'true',
};
