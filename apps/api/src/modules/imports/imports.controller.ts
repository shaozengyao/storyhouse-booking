import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { ValidateImportDto } from './dto/import.dto';
import { ImportsService } from './imports.service';

/**
 * B2-1 Excel 导入向导（PS-32）：模板 → 预检 → 确认导入 → 批次详情。
 * 仅店长可导入；预检不写业务数据，确认导入单事务写入并留审计。
 */
@Controller(['store/imports', 'imports'])
@Roles(Role.SHOP_MANAGER)
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  @Get('templates')
  template(@Query('type') type: string) {
    return this.importsService.template(type || 'THEME');
  }

  @Post('validate')
  @HttpCode(HttpStatus.OK)
  validate(@CurrentUser() user: AuthUser, @Body() dto: ValidateImportDto) {
    return this.importsService.validate(user, dto);
  }

  @Get(':batchNo')
  detail(@CurrentUser() user: AuthUser, @Param('batchNo') batchNo: string) {
    return this.importsService.detail(user, batchNo);
  }

  /** 错误行导出（CSV，BOM）；应用账号只读，不参与写入 */
  @Get(':batchNo/errors.csv')
  async errorsCsv(
    @CurrentUser() user: AuthUser,
    @Param('batchNo') batchNo: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.importsService.errorCsv(user, batchNo);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="import-errors.csv"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    res.send(file.content);
  }

  @Post(':batchNo/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@CurrentUser() user: AuthUser, @Param('batchNo') batchNo: string) {
    return this.importsService.confirm(user, batchNo);
  }
}
