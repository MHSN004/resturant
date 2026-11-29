import { Body, Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean, IsEmail, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min,
} from 'class-validator';
import type { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { SLUG_RE, slugify } from '@dineflow/shared';
import { PasswordService } from '../auth/crypto.services';
import { CurrentAdmin, Roles, type AdminPrincipal } from '../common/decorators';
import { badRequest, notFound } from '../common/http-errors';
import { addDays, pktDayRange, pktDateString } from '../common/time';
import type { Env } from '../config/env';
import { AuditAction, AuditService } from '../core.module';
import { PrismaService } from '../prisma/prisma.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimLower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class OnboardRestaurantDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 80) name!: string;
  @ApiPropertyOptional({ description: 'Restaurant code used for staff sign-in; generated from the name if omitted' })
  @IsOptional() @Transform(trimLower) @Matches(SLUG_RE, { message: 'Code: 3-40 lowercase letters, digits and dashes' }) slug?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(60) city?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(30) phone?: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 80) ownerName!: string;
  @ApiProperty() @Transform(trimLower) @IsEmail() ownerEmail!: string;
  @ApiProperty() @IsString() @Length(8, 128)
  @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, { message: 'Password needs a lowercase letter, an uppercase letter and a digit' })
  ownerPassword!: string;
  @ApiPropertyOptional({ description: 'Plan code; default TRIAL' }) @IsOptional() @IsString() @MaxLength(30) planCode?: string;
}

export class UpdateRestaurantAdminDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsUUID() planId?: string;
  @ApiPropertyOptional({ example: '2027-01-31' }) @IsOptional() @IsISO8601({ strict: true }) subscriptionEndsAt?: string;
}

export class PlanDto {
  @ApiProperty() @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9_]{2,30}$/) code!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 60) name!: string;
  @ApiProperty({ description: 'paisa' }) @IsInt() @Min(0) @Max(1_000_000_000) priceMonthly!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(10_000) maxTables!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(10_000) maxStaff!: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

export class UpdatePlanDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 60) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) priceMonthly?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10_000) maxTables?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10_000) maxStaff?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

const restaurantListSelect = {
  id: true, name: true, slug: true, city: true, phone: true, isActive: true, subscriptionEndsAt: true, createdAt: true,
  plan: { select: { id: true, code: true, name: true } },
  users: { where: { role: 'OWNER' }, select: { fullName: true, email: true }, take: 1 },
  _count: { select: { tables: true, orders: true } },
} satisfies Prisma.RestaurantSelect;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  overview() {
    const { start, end } = pktDayRange(pktDateString());
    return this.prisma.withPlatform(async (tx) => {
      const now = new Date();
      const [restaurants, active, expired, ordersToday, revenueToday] = await Promise.all([
        tx.restaurant.count(),
        tx.restaurant.count({ where: { isActive: true, OR: [{ subscriptionEndsAt: null }, { subscriptionEndsAt: { gt: now } }] } }),
        tx.restaurant.count({ where: { subscriptionEndsAt: { lte: now } } }),
        tx.order.count({ where: { placedAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } } }),
        tx.payment.aggregate({ where: { status: 'CONFIRMED', confirmedAt: { gte: start, lt: end } }, _sum: { amount: true } }),
      ]);
      return { restaurants, active, expired, ordersToday, gmvToday: revenueToday._sum.amount ?? 0 };
    });
  }

  restaurants(search?: string) {
    return this.prisma.withPlatform(async (tx) => {
      const rows = await tx.restaurant.findMany({
        where: search
          ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { slug: { contains: search.toLowerCase() } }, { city: { contains: search, mode: 'insensitive' } }] }
          : undefined,
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: restaurantListSelect,
      });
      return rows.map(({ users, _count, ...r }) => ({
        ...r, owner: users[0] ?? null, tables: _count.tables, orders: _count.orders,
        subscriptionEndsAt: r.subscriptionEndsAt ? r.subscriptionEndsAt.toISOString() : null,
      }));
    });
  }

  /** FR-A1: restaurant + owner login + plan (trial by default). */
  async onboard(admin: AdminPrincipal, dto: OnboardRestaurantDto) {
    const passwordHash = await this.passwords.hash(dto.ownerPassword);
    return this.prisma.withPlatform(async (tx) => {
      const plan = await tx.subscriptionPlan.findUnique({ where: { code: dto.planCode?.toUpperCase() ?? 'TRIAL' } });
      if (!plan) throw badRequest('Unknown plan');
      const emailTaken = await tx.user.findUnique({ where: { email: dto.ownerEmail }, select: { id: true } });
      if (emailTaken) throw badRequest('That owner email is already registered');
      let slug = dto.slug ?? slugify(dto.name);
      if (slug.length < 3) slug = `${slug}-${randomBytes(2).toString('hex')}`;
      if (await tx.restaurant.findUnique({ where: { slug }, select: { id: true } })) {
        if (dto.slug) throw badRequest('That restaurant code is taken');
        slug = `${slug.slice(0, 33)}-${randomBytes(3).toString('hex')}`;
      }
      const ends = plan.code === 'TRIAL' ? addDays(new Date(), this.config.get('TRIAL_DAYS', { infer: true })) : addDays(new Date(), 30);
      const r = await tx.restaurant.create({
        data: { name: dto.name, slug, city: dto.city ?? null, phone: dto.phone ?? null, email: dto.ownerEmail, planId: plan.id, subscriptionEndsAt: ends },
      });
      await tx.user.create({
        data: { restaurantId: r.id, email: dto.ownerEmail, fullName: dto.ownerName, role: 'OWNER', passwordHash, phone: dto.phone ?? null },
      });
      await this.audit.record(tx, {
        restaurantId: r.id, userId: admin.userId, action: AuditAction.ADMIN_RESTAURANT_CREATED, entityType: 'restaurant', entityId: r.id,
        data: { name: r.name, slug, plan: plan.code },
      });
      return { id: r.id, name: r.name, slug: r.slug, subscriptionEndsAt: ends.toISOString() };
    });
  }

  update(admin: AdminPrincipal, id: string, dto: UpdateRestaurantAdminDto) {
    return this.prisma.withPlatform(async (tx) => {
      const r = await tx.restaurant.findUnique({ where: { id }, select: { id: true } });
      if (!r) throw notFound('Restaurant');
      if (dto.planId && !(await tx.subscriptionPlan.findUnique({ where: { id: dto.planId }, select: { id: true } }))) throw notFound('Plan');
      const ends = dto.subscriptionEndsAt
        ? (/^\d{4}-\d{2}-\d{2}$/.test(dto.subscriptionEndsAt) ? pktDayRange(dto.subscriptionEndsAt).end : new Date(dto.subscriptionEndsAt))
        : undefined;
      const updated = await tx.restaurant.update({
        where: { id },
        data: { isActive: dto.isActive, planId: dto.planId, subscriptionEndsAt: ends },
        select: restaurantListSelect,
      });
      if (dto.isActive === false) {
        await tx.refreshToken.updateMany({ where: { restaurantId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await this.audit.record(tx, {
        restaurantId: id, userId: admin.userId, action: AuditAction.ADMIN_RESTAURANT_UPDATED, entityType: 'restaurant', entityId: id, data: dto,
      });
      const { users, _count, ...rest } = updated;
      return { ...rest, owner: users[0] ?? null, tables: _count.tables, orders: _count.orders, subscriptionEndsAt: rest.subscriptionEndsAt?.toISOString() ?? null };
    });
  }

  plans() {
    return this.prisma.withPlatform((tx) => tx.subscriptionPlan.findMany({ orderBy: [{ sortOrder: 'asc' }, { priceMonthly: 'asc' }] }));
  }

  createPlan(admin: AdminPrincipal, dto: PlanDto) {
    return this.prisma.withPlatform(async (tx) => {
      const plan = await tx.subscriptionPlan.create({ data: dto });
      await this.audit.record(tx, { userId: admin.userId, action: AuditAction.ADMIN_PLAN_SAVED, entityType: 'subscription_plan', entityId: plan.id, data: dto });
      return plan;
    });
  }

  updatePlan(admin: AdminPrincipal, id: string, dto: UpdatePlanDto) {
    return this.prisma.withPlatform(async (tx) => {
      if (!(await tx.subscriptionPlan.findUnique({ where: { id }, select: { id: true } }))) throw notFound('Plan');
      const plan = await tx.subscriptionPlan.update({ where: { id }, data: dto });
      await this.audit.record(tx, { userId: admin.userId, action: AuditAction.ADMIN_PLAN_SAVED, entityType: 'subscription_plan', entityId: id, data: dto });
      return plan;
    });
  }
}

@ApiTags('super admin')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('admin')
export class AdminController {
  constructor(private readonly svc: AdminService) {}

  @Get('overview')
  overview(@CurrentAdmin() _a: AdminPrincipal) {
    return this.svc.overview();
  }

  @Get('restaurants')
  restaurants(@CurrentAdmin() _a: AdminPrincipal, @Query('search') search?: string) {
    return this.svc.restaurants(search?.trim().slice(0, 60) || undefined);
  }

  @Post('restaurants')
  onboard(@CurrentAdmin() a: AdminPrincipal, @Body() dto: OnboardRestaurantDto) {
    return this.svc.onboard(a, dto);
  }

  @Patch('restaurants/:id')
  update(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRestaurantAdminDto) {
    return this.svc.update(a, id, dto);
  }

  @Get('plans')
  plans(@CurrentAdmin() _a: AdminPrincipal) {
    return this.svc.plans();
  }

  @Post('plans')
  createPlan(@CurrentAdmin() a: AdminPrincipal, @Body() dto: PlanDto) {
    return this.svc.createPlan(a, dto);
  }

  @Patch('plans/:id')
  updatePlan(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePlanDto) {
    return this.svc.updatePlan(a, id, dto);
  }
}

@Module({ controllers: [AdminController], providers: [AdminService] })
export class AdminModule {}
