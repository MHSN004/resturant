import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, Length, Matches, Max,
  MaxLength, Min, ValidateNested,
} from 'class-validator';
import { DiscountType, EXPENSE_CATEGORIES, HEX_COLOR_RE, PaymentTiming, USERNAME_RE } from '@dineflow/shared';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimLower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : value);
const PASSWORD_RULE = /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;
const PASSWORD_MSG = 'Password needs 8+ characters with a lowercase letter, an uppercase letter and a digit';

// ── Restaurant settings ──
export class UpdateRestaurantDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 80) name?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsEmail() email?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) address?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(60) city?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsUrl({ protocols: ['https', 'http'], require_protocol: true }) @MaxLength(500)
  logoUrl?: string | null;
  @ApiPropertyOptional() @IsOptional() @Matches(HEX_COLOR_RE) primaryColor?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HEX_COLOR_RE) accentColor?: string;
  @ApiPropertyOptional({ description: 'basis points' }) @IsOptional() @IsInt() @Min(0) @Max(5000) taxBp?: number;
  @ApiPropertyOptional({ description: 'basis points' }) @IsOptional() @IsInt() @Min(0) @Max(5000) serviceChargeBp?: number;
  @ApiPropertyOptional({ enum: [PaymentTiming.PAY_AFTER, PaymentTiming.PAY_FIRST] })
  @IsOptional() @IsIn([PaymentTiming.PAY_AFTER, PaymentTiming.PAY_FIRST]) paymentTiming?: 'PAY_AFTER' | 'PAY_FIRST';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requireWaiterToOpen?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() loyaltyEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100) pointsPer100?: number;
  @ApiPropertyOptional({ description: 'paisa' }) @IsOptional() @IsInt() @Min(0) @Max(100_000) pointValuePaisa?: number;
  @ApiPropertyOptional({ description: 'Shown to customers paying digitally, e.g. account titles and numbers' })
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) paymentInstructions?: string | null;
}

// ── Menu ──
export class CategoryDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 60) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdateCategoryDto extends PartialType(CategoryDto) {}

export class MenuOptionDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 40) groupName!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 60) name!: string;
  @ApiProperty({ description: 'paisa' }) @IsInt() @Min(0) @Max(10_000_000) priceDelta!: number;
}

export class MenuItemDto {
  @ApiProperty() @IsUUID() categoryId!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) description?: string | null;
  @ApiProperty({ description: 'paisa' }) @IsInt() @Min(0) @Max(100_000_000) price!: number;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsUrl({ protocols: ['https', 'http'], require_protocol: true }) @MaxLength(500)
  imageUrl?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAvailable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isFeatured?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
  @ApiPropertyOptional({ type: [MenuOptionDto], description: 'Replaces all add-ons of the item' })
  @IsOptional() @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => MenuOptionDto)
  options?: MenuOptionDto[];
}
export class UpdateMenuItemDto extends PartialType(MenuItemDto) {}

export class AvailabilityDto {
  @ApiProperty() @IsBoolean() isAvailable!: boolean;
}

// ── Tables ──
export class TableDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 30) label!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) area?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) seats?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdateTableDto extends PartialType(TableDto) {}

export class BulkTablesDto {
  @ApiProperty({ example: 'T' }) @Transform(trim) @IsString() @Length(0, 10) prefix!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(500) from!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(500) to!: number;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) area?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) seats?: number;
}

// ── Staff ──
export class CreateStaffDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 80) fullName!: string;
  @ApiProperty() @Transform(trimLower) @Matches(USERNAME_RE, { message: 'Username: 3-32 lowercase letters, digits, dot, dash or underscore' })
  username!: string;
  @ApiProperty({ enum: ['MANAGER', 'KITCHEN', 'WAITER'] }) @IsIn(['MANAGER', 'KITCHEN', 'WAITER'])
  role!: 'MANAGER' | 'KITCHEN' | 'WAITER';
  @ApiProperty() @IsString() @Length(8, 128) @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) password!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) phone?: string | null;
}

export class UpdateStaffDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 80) fullName?: string;
  @ApiPropertyOptional({ enum: ['MANAGER', 'KITCHEN', 'WAITER'] }) @IsOptional() @IsIn(['MANAGER', 'KITCHEN', 'WAITER'])
  role?: 'MANAGER' | 'KITCHEN' | 'WAITER';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(8, 128) @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) password?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) phone?: string | null;
}

// ── Offers ──
export class OfferDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 80) title!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(300) description?: string | null;
  @ApiProperty({ enum: [DiscountType.PERCENT, DiscountType.FIXED] }) @IsIn([DiscountType.PERCENT, DiscountType.FIXED])
  discountType!: 'PERCENT' | 'FIXED';
  @ApiProperty({ description: 'PERCENT: bp, FIXED: paisa' }) @IsInt() @Min(1) @Max(100_000_000) discountValue!: number;
  @ApiPropertyOptional({ description: 'paisa' }) @IsOptional() @IsInt() @Min(0) @Max(100_000_000) minBillAmount?: number;
  @ApiPropertyOptional({ description: 'paisa' }) @IsOptional() @IsInt() @Min(1) @Max(100_000_000) maxDiscount?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(365) validDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdateOfferDto extends PartialType(OfferDto) {}

// ── Expenses ──
export class ExpenseDto {
  @ApiProperty({ enum: EXPENSE_CATEGORIES }) @IsIn(EXPENSE_CATEGORIES) category!: string;
  @ApiProperty({ description: 'paisa' }) @IsInt() @Min(1) @Max(1_000_000_000) amount!: number;
  @ApiProperty({ example: '2026-11-29' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) spentOn!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(300) note?: string | null;
}
