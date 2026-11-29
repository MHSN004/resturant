import {
  Body, Controller, DefaultValuePipe, Delete, Get, HttpCode, Module, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ORDER_STATUSES, type OrderStatus, type UserRole } from '@dineflow/shared';
import { CurrentCustomer, CurrentStaff, Public, Roles } from '../common/decorators';
import { SESSION_TOKEN_HEADER, SessionTokenGuard } from '../common/guards';
import { badRequest } from '../common/http-errors';
import type { CustomerPrincipal, StaffPrincipal } from '../common/types/auth.types';
import { BillingService } from './billing.service';
import {
  ConfirmPaymentDto, CouponDto, CustomerPaymentDto, CustomerRequestDto, DiscountDto, PlaceOrderDto, ReasonDto, ReviewDto,
  StaffPaymentDto, UpdateOrderStatusDto, UpdateRequestDto,
} from './dining.dto';
import { OrdersService } from './orders.service';
import { RequestsService, ReviewsService } from './requests-reviews.service';
import { SessionService } from './session.service';

const ALL_STAFF: UserRole[] = ['OWNER', 'MANAGER', 'KITCHEN', 'WAITER'];
const FLOOR: UserRole[] = ['OWNER', 'MANAGER', 'WAITER'];
const MGMT: UserRole[] = ['OWNER', 'MANAGER'];

/** Customer endpoints — no account, authorised by the QR code and then the table-session token. */
@ApiTags('public (customer)')
@Public()
@Controller('public')
export class PublicController {
  constructor(
    private readonly sessions: SessionService,
    private readonly orders: OrdersService,
    private readonly billing: BillingService,
    private readonly requests: RequestsService,
    private readonly reviews: ReviewsService,
  ) {}

  @Get('tables/:qrToken')
  preview(@Param('qrToken') qrToken: string) {
    return this.sessions.preview(qrToken);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('tables/:qrToken/session') @HttpCode(200)
  join(@Param('qrToken') qrToken: string) {
    return this.sessions.join(qrToken);
  }

  @ApiHeader({ name: SESSION_TOKEN_HEADER }) @UseGuards(SessionTokenGuard)
  @Get('session')
  session(@CurrentCustomer() c: CustomerPrincipal) {
    return this.sessions.viewById(c.restaurantId, c.sessionId);
  }

  @ApiHeader({ name: SESSION_TOKEN_HEADER }) @UseGuards(SessionTokenGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('session/orders')
  placeOrder(@CurrentCustomer() c: CustomerPrincipal, @Body() dto: PlaceOrderDto) {
    return this.orders.place({ restaurantId: c.restaurantId, sessionId: c.sessionId, source: 'CUSTOMER', userId: null }, dto);
  }

  @ApiHeader({ name: SESSION_TOKEN_HEADER }) @UseGuards(SessionTokenGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('session/requests')
  request(@CurrentCustomer() c: CustomerPrincipal, @Body() dto: CustomerRequestDto) {
    return this.requests.create(c, dto.type);
  }

  @ApiHeader({ name: SESSION_TOKEN_HEADER }) @UseGuards(SessionTokenGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('session/payments')
  pay(@CurrentCustomer() c: CustomerPrincipal, @Body() dto: CustomerPaymentDto) {
    return this.billing.customerPay(c, dto);
  }

  @ApiHeader({ name: SESSION_TOKEN_HEADER }) @UseGuards(SessionTokenGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('session/coupon')
  coupon(@CurrentCustomer() c: CustomerPrincipal, @Body() dto: CouponDto) {
    return this.billing.customerCoupon(c, dto);
  }

  @ApiHeader({ name: SESSION_TOKEN_HEADER }) @UseGuards(SessionTokenGuard)
  @Post('session/review')
  review(@CurrentCustomer() c: CustomerPrincipal, @Body() dto: ReviewDto) {
    return this.reviews.submit(c, dto);
  }
}

@ApiTags('orders (kitchen / waiter)')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** ?status=PLACED,PREPARING (default: all active). ?history=1 lists the last 24 h instead. */
  @Roles(...ALL_STAFF)
  @Get()
  list(
    @CurrentStaff() s: StaffPrincipal,
    @Query('status') status?: string,
    @Query('history') history?: string,
  ) {
    if (history) return this.orders.list(s, undefined, 24);
    if (!status) return this.orders.active(s);
    const statuses = status.split(',').map((x) => x.trim().toUpperCase()) as OrderStatus[];
    if (statuses.some((x) => !ORDER_STATUSES.includes(x))) throw badRequest('Unknown order status');
    return this.orders.list(s, statuses, 24);
  }

  @Roles(...ALL_STAFF)
  @Patch(':id/status')
  status(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOrderStatusDto) {
    return this.orders.updateStatus(s, id, dto.status, dto.reason);
  }

  @Roles('OWNER', 'MANAGER', 'KITCHEN')
  @Post(':id/items/:itemId/cancel') @HttpCode(200)
  cancelItem(
    @CurrentStaff() s: StaffPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.orders.cancelItem(s, id, itemId, dto.reason);
  }

  @Roles(...FLOOR)
  @Post('table/:tableId')
  placeForTable(@CurrentStaff() s: StaffPrincipal, @Param('tableId', ParseUUIDPipe) tableId: string, @Body() dto: PlaceOrderDto) {
    return this.orders.placeForTable(s, tableId, dto);
  }
}

@ApiTags('sessions & bills')
@ApiBearerAuth()
@Controller('sessions')
export class SessionsController {
  constructor(
    private readonly sessions: SessionService,
    private readonly billing: BillingService,
  ) {}

  @Roles(...FLOOR)
  @Get()
  open(@CurrentStaff() s: StaffPrincipal) {
    return this.sessions.listOpen(s);
  }

  @Roles(...FLOOR)
  @Get(':id')
  one(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.viewById(s.restaurantId, id);
  }

  @Roles(...FLOOR)
  @Post('open/:tableId')
  openTable(@CurrentStaff() s: StaffPrincipal, @Param('tableId', ParseUUIDPipe) tableId: string) {
    return this.sessions.staffOpen(s, tableId);
  }

  @Roles(...FLOOR)
  @Post(':id/close') @HttpCode(200)
  close(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.staffClose(s, id);
  }

  @Roles(...FLOOR)
  @Post(':id/payments')
  recordPayment(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StaffPaymentDto) {
    return this.billing.staffRecordPayment(s, id, dto);
  }

  @Roles(...MGMT)
  @Post(':id/discounts')
  addDiscount(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DiscountDto) {
    return this.billing.addDiscount(s, id, dto);
  }

  @Roles(...MGMT)
  @Delete(':id/discounts/:discountId')
  removeDiscount(
    @CurrentStaff() s: StaffPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('discountId', ParseUUIDPipe) discountId: string,
  ) {
    return this.billing.removeDiscount(s, id, discountId);
  }

  @Roles(...FLOOR)
  @Post(':id/coupon') @HttpCode(200)
  coupon(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CouponDto) {
    return this.billing.staffCoupon(s, id, dto);
  }
}

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(private readonly billing: BillingService) {}

  @Roles(...FLOOR)
  @Get('pending')
  pending(@CurrentStaff() s: StaffPrincipal) {
    return this.billing.pendingPayments(s);
  }

  /** Waiters confirm cash they collected; managers/owners confirm digital transaction IDs too. */
  @Roles(...FLOOR)
  @Post(':id/confirm') @HttpCode(200)
  confirm(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmPaymentDto) {
    return this.billing.confirm(s, id, dto.tendered);
  }

  @Roles(...FLOOR)
  @Post(':id/reject') @HttpCode(200)
  reject(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return this.billing.reject(s, id, dto.reason);
  }
}

@ApiTags('service requests')
@ApiBearerAuth()
@Controller('requests')
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Roles(...FLOOR)
  @Get()
  open(@CurrentStaff() s: StaffPrincipal) {
    return this.requests.listOpen(s);
  }

  @Roles(...FLOOR)
  @Patch(':id')
  update(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRequestDto) {
    return this.requests.update(s, id, dto.status);
  }
}

@ApiTags('reviews')
@ApiBearerAuth()
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Roles(...MGMT)
  @Get()
  summary(@CurrentStaff() s: StaffPrincipal, @Query('days', new DefaultValuePipe(30), ParseIntPipe) days: number) {
    return this.reviews.summary(s, Math.min(Math.max(days, 1), 365));
  }
}

@Module({
  controllers: [PublicController, OrdersController, SessionsController, PaymentsController, RequestsController, ReviewsController],
  providers: [SessionService, OrdersService, BillingService, RequestsService, ReviewsService, SessionTokenGuard],
  exports: [SessionService],
})
export class DiningModule {}
