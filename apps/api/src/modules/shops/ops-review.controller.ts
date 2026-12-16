import { Body, Controller, Get, Param, Post, Query, UseFilters } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { FormValidationFilter } from '../../common/filters/form-validation.filter';
import { Role } from '../../common/enums/role.enum';
import { ReviewDecisionDto, TakeDownDto } from './dto/review-decision.dto';
import { OpsReviewService } from './ops-review.service';

/**
 * 运营端主题审核工作台（PO-05 / PO-05-D）。
 * 运营账号 = user_account(STAFF) + shop_member(REGIONAL_OPS)，
 * 可见门店 = 该账号绑定的门店集合（Q-10 前不开放跨区全域）。
 */
@Controller('ops')
@Roles(Role.REGIONAL_OPS)
@UseFilters(FormValidationFilter)
export class OpsReviewController {
  constructor(private readonly reviews: OpsReviewService) {}

  /** 4-8 审核列表 */
  @Get('themes/reviews')
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('shopId') shopId?: string,
    @Query('riskLevel') riskLevel?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.reviews.listReviews(user, {
      status,
      shopId,
      riskLevel,
      from,
      to,
      keyword,
      page,
      pageSize,
    });
  }

  /** 4-9 审核详情：快照 / 当前值 / 差异 / AI-08 命中项 */
  @Get('themes/reviews/:reviewId')
  detail(@CurrentUser() user: AuthUser, @Param('reviewId') reviewId: string) {
    return this.reviews.getReview(user, reviewId);
  }

  /** 4-10 通过 / 驳回 */
  @Post('themes/reviews/:reviewId/decide')
  decide(
    @CurrentUser() user: AuthUser,
    @Param('reviewId') reviewId: string,
    @Body() dto: ReviewDecisionDto,
  ) {
    return this.reviews.decide(user, reviewId, dto);
  }

  /** 4-11 放行下线：玩家端立即不可见，已确认/进行中场次不自动取消 */
  @Post('themes/:themeId/take-down')
  takeDown(
    @CurrentUser() user: AuthUser,
    @Param('themeId') themeId: string,
    @Body() dto: TakeDownDto,
  ) {
    return this.reviews.takeDown(user, themeId, dto);
  }

  /** 4-12 运营可见门店（审核筛选与开户列表的最小读取版） */
  @Get('shops')
  shops(@CurrentUser() user: AuthUser) {
    return this.reviews.listShops(user);
  }
}
