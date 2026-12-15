import { createHmac, timingSafeEqual } from 'node:crypto';

export type PaymentCallbackStatus = 'SUCCESS' | 'FAILED';

export interface PaymentSignaturePayload {
  outTradeNo: string;
  /** 支付金额（分），必须与服务端 payment_record 一致 */
  amount: number;
  status: PaymentCallbackStatus;
  /** Unix 秒级时间戳，用于防重放 */
  timestamp: string;
}

/** 回调待签名串：字段顺序固定，避免不同端拼接不一致。 */
export function canonicalPaymentString(payload: PaymentSignaturePayload): string {
  return [payload.outTradeNo, payload.amount, payload.status, payload.timestamp].join('\n');
}

export function signPaymentPayload(secret: string, payload: PaymentSignaturePayload): string {
  return createHmac('sha256', secret).update(canonicalPaymentString(payload)).digest('hex');
}

/** 常量时间比较，避免签名被逐字节探测。 */
export function verifyPaymentSignature(
  secret: string,
  payload: PaymentSignaturePayload,
  signature: string,
): boolean {
  if (!secret || !signature) {
    return false;
  }
  const expected = signPaymentPayload(secret, payload);
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(signature.toLowerCase(), 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
