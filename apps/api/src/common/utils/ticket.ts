/**
 * 客单价唯一公式：净实收（支付 − 退款）/ 完成订单数。
 * 看板与周报共用，避免一边用支付额、一边用净额。
 */
export function avgTicketFen(netRevenueFen: number, completedOrders: number): number {
  return completedOrders > 0 ? Math.round(netRevenueFen / completedOrders) : 0;
}
