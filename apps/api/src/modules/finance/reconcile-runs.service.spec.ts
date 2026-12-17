import {
  bucketDiffs,
  reconcileVerdict,
  resolutionStateOf,
  type ReconcileCounts,
} from './reconcile-runs.service';

const base: ReconcileCounts = {
  ticketCount: 2,
  ticketFen: 20000,
  addonCount: 1,
  addonFen: 3000,
  refundCount: 1,
  refundFen: 5000,
  ledgerCount: 4,
  ledgerFen: 18000,
};

describe('reconcileVerdict', () => {
  it('业务笔数与净额均等于台账时 MATCHED', () => {
    expect(reconcileVerdict(base)).toEqual({
      status: 'MATCHED',
      businessCount: 4,
      businessFen: 18000,
      countDelta: 0,
      netDelta: 0,
    });
  });

  it('金额不等时 DIFF，且差额带符号（业务 − 台账）', () => {
    const verdict = reconcileVerdict({ ...base, ledgerFen: 17000 });
    expect(verdict.status).toBe('DIFF');
    expect(verdict.countDelta).toBe(0);
    expect(verdict.netDelta).toBe(1000);
  });

  it('仅笔数不等也判 DIFF（退款为净额减项）', () => {
    const verdict = reconcileVerdict({ ...base, ledgerCount: 5 });
    expect(verdict.status).toBe('DIFF');
    expect(verdict.countDelta).toBe(-1);
    expect(verdict.netDelta).toBe(0);
  });
});

describe('bucketDiffs', () => {
  it('两侧金额相等的业务键不入队', () => {
    expect(
      bucketDiffs(
        'PAYMENT',
        [{ bizKey: 'SH001', amountFen: 10000, orderId: 1 }],
        [{ bizKey: 'SH001', amountFen: 10000, orderId: 1 }],
      ),
    ).toEqual([]);
  });

  it('台账有业务无 → MISSING_LOCAL；业务有台账无 → MISSING_PROVIDER', () => {
    const diffs = bucketDiffs(
      'PAYMENT',
      [{ bizKey: 'SH002', amountFen: 5000, orderId: 2 }],
      [{ bizKey: 'SH001', amountFen: 10000, orderId: 1 }],
    );
    expect(diffs).toHaveLength(2);
    const local = diffs.find((item) => item.bizKey === 'SH001');
    expect(local).toMatchObject({
      diffType: 'MISSING_LOCAL',
      bizFen: 0,
      ledgerFen: 10000,
      deltaFen: -10000,
      amountFen: 10000,
      orderId: 1,
    });
    const provider = diffs.find((item) => item.bizKey === 'SH002');
    expect(provider).toMatchObject({
      diffType: 'MISSING_PROVIDER',
      bizFen: 5000,
      ledgerFen: 0,
      deltaFen: 5000,
      amountFen: 5000,
      orderId: 2,
    });
  });

  it('同键金额不等 → AMOUNT_MISMATCH，差额取绝对值放 amount_fen', () => {
    const [diff] = bucketDiffs(
      'ADDON',
      [{ bizKey: '12', amountFen: 3000, orderId: 3 }],
      [{ bizKey: '12', amountFen: 2000, orderId: 3 }],
    );
    expect(diff).toMatchObject({
      bizType: 'ADDON',
      diffType: 'AMOUNT_MISMATCH',
      deltaFen: 1000,
      amountFen: 1000,
    });
  });

  it('退款按负数比对，台账有业务无时差额为正', () => {
    const [diff] = bucketDiffs('REFUND', [], [{ bizKey: 'RF001', amountFen: -5000, orderId: 4 }]);
    expect(diff).toMatchObject({
      diffType: 'MISSING_LOCAL',
      bizFen: 0,
      ledgerFen: -5000,
      deltaFen: 5000,
      amountFen: 5000,
    });
  });

  it('同键多行先合并再比对', () => {
    const diffs = bucketDiffs(
      'PAYMENT',
      [
        { bizKey: 'SH003', amountFen: 1000, orderId: 5 },
        { bizKey: 'SH003', amountFen: 2000, orderId: 5 },
      ],
      [{ bizKey: 'SH003', amountFen: 3000, orderId: 5 }],
    );
    expect(diffs).toEqual([]);
  });
});

describe('resolutionStateOf', () => {
  it('补录/挂账结案为 RESOLVED，忽略为 IGNORED', () => {
    expect(resolutionStateOf('SUPPLEMENT')).toBe('RESOLVED');
    expect(resolutionStateOf('SUSPEND')).toBe('RESOLVED');
    expect(resolutionStateOf('IGNORE')).toBe('IGNORED');
  });
});
