import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

const trimLower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class LoginDto {
  @ApiProperty() @Transform(trimLower) @IsEmail() @MaxLength(254)
  email!: string;

  @ApiProperty() @IsString() @MinLength(1) @MaxLength(128)
  password!: string;
}

export class StaffLoginDto {
  @ApiProperty({ description: 'Restaurant code (slug)' }) @Transform(trimLower) @IsString() @Length(3, 40)
  restaurant!: string;

  @ApiProperty() @Transform(trimLower) @IsString() @Length(3, 32)
  username!: string;

  @ApiProperty() @IsString() @MinLength(1) @MaxLength(128)
  password!: string;
}

export class RefreshDto {
  @ApiProperty() @IsString() @Length(20, 200)
  refreshToken!: string;
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(128)
  currentPassword!: string;

  @ApiProperty() @IsString() @Length(8, 128)
  @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, { message: 'Password needs a lowercase letter, an uppercase letter and a digit' })
  newPassword!: string;
}
