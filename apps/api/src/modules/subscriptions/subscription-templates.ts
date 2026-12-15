/**
 * B2-5 订阅消息：PRD 7.5 的 3 条玩家模板。
 * 真实下发需要模板过审 + 类目资质，当前统一返回 EXTERNAL_BLOCKED，
 * 只允许落 subscription_record（subscribe_grant）与 notification_record，不伪造 SENT。
 */
export const SUBSCRIPTION_TEMPLATES = [
  {
    code: 'N-04',
    name: '拼场结果（成局/流局）',
    sceneCodes: ['N-04', 'N-06'],
    notificationTemplate: 'GROUP_SUCCESS',
    scope: 'ONCE',
    wxTemplateId: null,
    status: 'EXTERNAL_BLOCKED',
  },
  {
    code: 'N-05',
    name: '开场前 2 小时提醒',
    sceneCodes: ['N-05'],
    notificationTemplate: 'CLASS_REMINDER',
    scope: 'ONCE',
    wxTemplateId: null,
    status: 'EXTERNAL_BLOCKED',
  },
  {
    code: 'N-07',
    name: '退款结果通知',
    sceneCodes: ['N-07'],
    notificationTemplate: 'REFUND_RESULT',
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
  '模板未过审、类目资质未齐备，真实订阅消息无法下发；当前只落授权记录与站内消息';
