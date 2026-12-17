import { InternalServerErrorException } from '@nestjs/common';
import { ErrorCode } from '../enums/error-code.enum';
import { AuditService } from './audit.service';
import type { DatabaseService } from '../../database/database.service';

function build(fail: boolean): AuditService {
  const db = {
    execute: jest.fn(async () => {
      if (fail) throw new Error("Unknown column 'x' in 'field list'");
      return { affectedRows: 1 };
    }),
  } as unknown as DatabaseService;
  return new AuditService(db);
}

const entry = {
  action: 'EXPORT_CREATE',
  objectType: 'export',
  objectId: 12,
  after: { result: 'SUCCESS' },
};

describe('AuditService（审计写入口径）', () => {
  it('writeStrict：写入失败返回可诊断的 50001 与动作文案，不泄露底层 SQL', async () => {
    const audit = build(true);
    const error = await audit.writeStrict(entry).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    const response = (error as InternalServerErrorException).getResponse() as {
      code: number;
      message: string;
      data: Record<string, unknown>;
    };
    expect((error as InternalServerErrorException).getStatus()).toBe(500);
    expect(response.code).toBe(ErrorCode.AUDIT_WRITE_FAILED);
    expect(response.message).toContain('审计写入失败');
    expect(response.message).toContain('EXPORT_CREATE');
    expect(response.data).toMatchObject({ action: 'EXPORT_CREATE', retryable: true });
    expect(JSON.stringify(response)).not.toContain('Unknown column');
  });

  it('write：写入失败仍不阻断主流程（保持原有非严格语义）', async () => {
    const audit = build(true);
    await expect(audit.write(entry)).resolves.toBeUndefined();
  });
});
