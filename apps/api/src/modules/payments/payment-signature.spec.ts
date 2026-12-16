import {
  signPaymentPayload,
  verifyPaymentSignature,
  type PaymentSignaturePayload,
} from './payment-signature';

const SECRET = 'unit-test-payment-callback-secret-0123456789';
const PAYLOAD: PaymentSignaturePayload = {
  outTradeNo: 'PAY202612150001',
  amount: 12800,
  status: 'SUCCESS',
  timestamp: '1797331200',
};

describe('payment-signature', () => {
  it('合法签名可验证通过', () => {
    const signature = signPaymentPayload(SECRET, PAYLOAD);
    expect(verifyPaymentSignature(SECRET, PAYLOAD, signature)).toBe(true);
    expect(verifyPaymentSignature(SECRET, PAYLOAD, signature.toUpperCase())).toBe(true);
  });

  it('金额被篡改后验签失败', () => {
    const signature = signPaymentPayload(SECRET, PAYLOAD);
    expect(verifyPaymentSignature(SECRET, { ...PAYLOAD, amount: 1 }, signature)).toBe(false);
  });

  it('错误密钥或缺失签名时验签失败', () => {
    const signature = signPaymentPayload(SECRET, PAYLOAD);
    expect(verifyPaymentSignature('another-secret', PAYLOAD, signature)).toBe(false);
    expect(verifyPaymentSignature(SECRET, PAYLOAD, '')).toBe(false);
    expect(verifyPaymentSignature('', PAYLOAD, signature)).toBe(false);
  });
});
