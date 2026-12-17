import { http } from './http';

export interface CashierSlot {
  slotId: string;
  themeId: string;
  themeName: string;
  themeType: string;
  roomName: string;
  startAt: string;
  endAt: string;
  saleMode: 'PACKAGE' | 'GROUP' | 'MIXED' | string;
  minPlayers: number;
  maxPlayers: number;
  packagePrice: number;
  seatPrice: number;
  soldSeats: number;
  remaining: number;
  status: string;
  groupDeadline: string | null;
  depositRate: number;
  depositAmount: number;
}

export interface CashierOrderResult {
  orderId: string;
  orderNo: string;
  status: string;
  paidAmount: number;
  totalAmount: number;
  expectedAmount: number;
  immediate: boolean;
  tip?: string;
}

export interface PaymentRow {
  id: string;
  outTradeNo: string;
  payType: string;
  provider: string;
  amount: number;
  status: string;
  paidAt: string | null;
  collectedBy: string | number | null;
  collectedNote: string | null;
  collectedByName?: string | null;
}

export interface PaymentListResult {
  orderId: string;
  orderNo: string;
  totalAmount: number;
  paidAmount: number;
  refundedAmount: number;
  list: PaymentRow[];
}

export const cashierApi = {
  slots: (params: {
    shopId: string;
    from?: string;
    to?: string;
    keyword?: string;
    includeFull?: string;
  }): Promise<{ list: CashierSlot[]; from: string; to: string }> =>
    http.get('/store/cashier/slots', params),

  createOrder: (
    payload: {
      slotId: string;
      mode: 'PACKAGE' | 'GROUP';
      seats: number;
      contactName: string;
      contactPhone: string;
      collectMode: 'IMMEDIATE' | 'LATER';
      payMethod?: string;
      paidAmount?: number;
      note?: string;
      overrideAmount?: number;
      overrideReason?: string;
      remark?: string;
    },
    idempotencyKey: string,
  ): Promise<CashierOrderResult> =>
    http.post('/store/cashier/orders', payload, { 'Idempotency-Key': idempotencyKey }),

  payments: (orderId: string): Promise<PaymentListResult> =>
    http.get(`/store/orders/${orderId}/payments`),

  registerPayment: (
    orderId: string,
    payload: { payType: 'DEPOSIT' | 'FULL' | 'EXTRA'; payMethod: string; amount: number; collectedNote?: string },
    idempotencyKey?: string,
  ): Promise<{ paymentId: string; paidAmount: number; orderStatus: string }> =>
    http.post(`/store/orders/${orderId}/payments`, payload, idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined),
};
