/* eslint-disable no-console */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { StaffLeaveService } from '../modules/staff/staff-leave.service';

/**
 * 受控脚本：确认「唯一店长本人请假」的平台工单（AC-27 / Q-02）。
 *
 * 用法（仅运维在受控环境执行，平台侧人工核对后跑）：
 *   npm run staff:confirm-leave -w @storyhouse/api -- OPS-20261216103000-123
 *   npm run staff:confirm-leave -w @storyhouse/api -- OPS-... --note "已电话核实，同意"
 *
 * 幂等：工单非 PENDING_CONFIRM 时直接失败，不会重复审批；
 * 留痕：ops_ticket_action(CLOSE) + audit_log(STAFF_LEAVE_PLATFORM_CONFIRM, appSource=OPS)。
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const ticketNo = args.find((arg) => !arg.startsWith('--'));
  const noteIndex = args.findIndex((arg) => arg === '--note');
  const note = noteIndex >= 0 ? args[noteIndex + 1] : undefined;

  if (!ticketNo) {
    console.error('用法：npm run staff:confirm-leave -w @storyhouse/api -- <OPS-工单号> [--note "确认说明"]');
    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const leaves = app.get(StaffLeaveService);
    const result = await leaves.confirmPlatformTicket(ticketNo, note);
    console.log(
      `已确认 ${result.ticketNo}：请假 ${result.leaveId} → ${result.status}，影响任务 ${
        result.affectedTaskIds.length
      } 条${result.affectedTaskIds.length ? `（${result.affectedTaskIds.join(', ')}）` : ''}`,
    );
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(`确认失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
