/**
 * B2-5 订阅消息：product-review v2.4 §8 的 4 条模板（N-02/N-03/N-04/N-06）。
 * 真实下发需要模板过审 + 类目资质，当前统一返回 EXTERNAL_BLOCKED，
 * 只允许落 subscribe_grant 与 notification_record，不伪造 SENT。
 */
export const SUBSCRIPTION_TEMPLATES = [
  {
    code: 'N-02',
    name: '拼场还差 N 人',
    sceneCodes: ['N-02'],
    notificationTemplate: 'GROUP_ALMOST_READY',
    scope: 'ONCE',
    wxTemplateId: null,
    status: 'EXTERNAL_BLOCKED',
  },
  {
    code: 'N-03',
    name: '拼场即将截止',
    sceneCodes: ['N-03'],
    notificationTemplate: 'PAY_TIMEOUT',
    scope: 'ONCE',
    wxTemplateId: null,
    status: 'EXTERNAL_BLOCKED',
  },
  {
    code: 'N-04',
    name: '已成局',
    sceneCodes: ['N-04'],
    notificationTemplate: 'GROUP_SUCCESS',
    scope: 'ONCE',
    wxTemplateId: null,
    status: 'EXTERNAL_BLOCKED',
  },
  {
    code: 'N-06',
    name: '未成局已退款',
    sceneCodes: ['N-06'],
    notificationTemplate: 'GROUP_CANCELLED_REFUND',
    scope: 'ONCE',
    wxTemplateId: null,
    status: 'EXTERNAL_BLOCKED',
  },
] as const;

export type SubscriptionTemplateCode = (typeof SUBSCRIPTION_TEMPLATES)[number]['code'];

export const SUBSCRIPTION_TEMPLATE_CODES = SUBSCRIPTION_TEMPLATES.map((item) => item.code);

export function findSubscriptionTemplate(code: string) {
  return SUBSCRIPTION_TEMPLATES.find((item) => item.code === code) ?? null;
}

export const SUBSCRIPTION_BLOCK_REASON =
  '4 条模板未过审、类目资质未齐备，真实订阅消息无法下发；当前只落授权记录与站内消息';
