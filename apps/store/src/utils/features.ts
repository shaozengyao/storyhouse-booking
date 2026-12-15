/**
 * V1 功能开关：今日可约属于 V1.1，代码保留但默认隐藏入口。
 * 打开方式：VITE_FEATURE_DAILY_OFFERS=true
 */
export const FEATURES = {
  dailyOffers: import.meta.env.VITE_FEATURE_DAILY_OFFERS === 'true',
};
