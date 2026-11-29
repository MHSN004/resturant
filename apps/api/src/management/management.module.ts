import {
  Body, Controller, Delete, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { UserRole } from '@dineflow/shared';
import { CurrentStaff, Roles } from '../common/decorators';
import { badRequest } from '../common/http-errors';
import { pktDateString } from '../common/time';
import type { StaffPrincipal } from '../common/types/auth.types';
import {
  AvailabilityDto, BulkTablesDto, CategoryDto, CreateStaffDto, ExpenseDto, MenuItemDto, OfferDto, TableDto,
  UpdateCategoryDto, UpdateMenuItemDto, UpdateOfferDto, UpdateRestaurantDto, UpdateStaffDto, UpdateTableDto,
} from './management.dto';
import { ManagementService } from './management.service';

const ALL_STAFF: UserRole[] = ['OWNER', 'MANAGER', 'KITCHEN', 'WAITER'];
const MGMT: UserRole[] = ['OWNER', 'MANAGER'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function dateParam(v: string | undefined, fallback: string): string {
  if (!v) return fallback;
  if (!DATE_RE.test(v)) throw badRequest('Dates must be YYYY-MM-DD');
  return v;
}

function monthStart(): string {
  return `${pktDateString().slice(0, 8)}01`;
}

@ApiTags('restaurant')
@ApiBearerAuth()
@Controller('restaurant')
export class RestaurantController {
  constructor(private readonly svc: ManagementService) {}

  /** Branding and settings; every staff screen needs the name, logo and colours. */
  @Roles(...ALL_STAFF) @Get()
  get(@CurrentStaff() s: StaffPrincipal) {
    return this.svc.getSettings(s);
  }

  @Roles('OWNER') @Patch()
  update(@CurrentStaff() s: StaffPrincipal, @Body() dto: UpdateRestaurantDto) {
    return this.svc.updateSettings(s, dto);
  }
}

@ApiTags('menu')
@ApiBearerAuth()
@Controller('menu')
export class MenuController {
  constructor(private readonly svc: ManagementService) {}

  @Roles(...ALL_STAFF) @Get()
  menu(@CurrentStaff() s: StaffPrincipal) {
    return this.svc.menu(s);
  }

  @Roles(...MGMT) @Post('categories')
  createCategory(@CurrentStaff() s: StaffPrincipal, @Body() dto: CategoryDto) {
    return this.svc.createCategory(s, dto);
  }

  @Roles(...MGMT) @Patch('categories/:id')
  updateCategory(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) {
    return this.svc.updateCategory(s, id, dto);
  }

  @Roles(...MGMT) @Delete('categories/:id')
  deleteCategory(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteCategory(s, id);
  }

  @Roles(...MGMT) @Post('items')
  createItem(@CurrentStaff() s: StaffPrincipal, @Body() dto: MenuItemDto) {
    return this.svc.createItem(s, dto);
  }

  @Roles(...MGMT) @Patch('items/:id')
  updateItem(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMenuItemDto) {
    return this.svc.updateItem(s, id, dto);
  }

  @Roles(...MGMT) @Delete('items/:id')
  deleteItem(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteItem(s, id);
  }

  @Roles('OWNER', 'MANAGER', 'KITCHEN') @Patch('items/:id/availability')
  availability(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AvailabilityDto) {
    return this.svc.setAvailability(s, id, dto);
  }
}

@ApiTags('tables')
@ApiBearerAuth()
@Controller('tables')
export class TablesController {
  constructor(private readonly svc: ManagementService) {}

  @Roles('OWNER', 'MANAGER', 'WAITER') @Get()
  list(@CurrentStaff() s: StaffPrincipal) {
    return this.svc.tables(s);
  }

  @Roles(...MGMT) @Post()
  create(@CurrentStaff() s: StaffPrincipal, @Body() dto: TableDto) {
    return this.svc.createTable(s, dto);
  }

  @Roles(...MGMT) @Post('bulk')
  bulk(@CurrentStaff() s: StaffPrincipal, @Body() dto: BulkTablesDto) {
    return this.svc.bulkCreateTables(s, dto);
  }

  @Roles(...MGMT) @Patch(':id')
  update(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTableDto) {
    return this.svc.updateTable(s, id, dto);
  }

  @Roles(...MGMT) @Post(':id/regenerate-qr')
  regenerate(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.regenerateQr(s, id);
  }
}

@ApiTags('staff')
@ApiBearerAuth()
@Controller('staff')
export class StaffController {
  constructor(private readonly svc: ManagementService) {}

  @Roles(...MGMT) @Get()
  list(@CurrentStaff() s: StaffPrincipal) {
    return this.svc.staff(s);
  }

  @Roles(...MGMT) @Post()
  create(@CurrentStaff() s: StaffPrincipal, @Body() dto: CreateStaffDto) {
    return this.svc.createStaff(s, dto);
  }

  @Roles(...MGMT) @Patch(':id')
  update(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStaffDto) {
    return this.svc.updateStaff(s, id, dto);
  }
}

@ApiTags('loyalty')
@ApiBearerAuth()
@Controller()
export class LoyaltyController {
  constructor(private readonly svc: ManagementService) {}

  @Roles(...MGMT) @Get('offers')
  offers(@CurrentStaff() s: StaffPrincipal) {
    return this.svc.offers(s);
  }

  @Roles(...MGMT) @Post('offers')
  createOffer(@CurrentStaff() s: StaffPrincipal, @Body() dto: OfferDto) {
    return this.svc.createOffer(s, dto);
  }

  @Roles(...MGMT) @Patch('offers/:id')
  updateOffer(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOfferDto) {
    return this.svc.updateOffer(s, id, dto);
  }

  @Roles(...MGMT) @Get('customers')
  customers(@CurrentStaff() s: StaffPrincipal, @Query('search') search?: string) {
    return this.svc.customers(s, search?.trim().slice(0, 40) || undefined);
  }
}

@ApiTags('finance')
@ApiBearerAuth()
@Controller()
export class FinanceController {
  constructor(private readonly svc: ManagementService) {}

  @Roles(...MGMT) @Get('reports/daily')
  daily(@CurrentStaff() s: StaffPrincipal, @Query('date') date?: string) {
    return this.svc.daily(s, dateParam(date, pktDateString()));
  }

  /** FR-O2: income and profit are owner-only. */
  @Roles('OWNER') @Get('reports/finance')
  finance(@CurrentStaff() s: StaffPrincipal, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.finance(s, dateParam(from, monthStart()), dateParam(to, pktDateString()));
  }

  @Roles('OWNER') @Get('expenses')
  expenses(@CurrentStaff() s: StaffPrincipal, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.expenses(s, dateParam(from, monthStart()), dateParam(to, pktDateString()));
  }

  @Roles('OWNER') @Post('expenses')
  createExpense(@CurrentStaff() s: StaffPrincipal, @Body() dto: ExpenseDto) {
    return this.svc.createExpense(s, dto);
  }

  @Roles('OWNER') @Delete('expenses/:id')
  deleteExpense(@CurrentStaff() s: StaffPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteExpense(s, id);
  }
}

@Module({
  controllers: [RestaurantController, MenuController, TablesController, StaffController, LoyaltyController, FinanceController],
  providers: [ManagementService],
})
export class ManagementModule {}
