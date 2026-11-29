import { Body, Controller, Get, Global, HttpCode, Module, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { USER_ROLES, type AuthResponse, type AuthUser } from '@dineflow/shared';
import { Public, ReqMeta, Roles } from '../common/decorators';
import type { AuthedRequest, RequestMeta } from '../common/types/auth.types';
import { ChangePasswordDto, LoginDto, RefreshDto, StaffLoginDto } from './auth.dto';
import { AuthService } from './auth.service';
import { PasswordService, TokenService } from './crypto.services';

const AUTH_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Throttle(AUTH_LIMIT) @Post('login') @HttpCode(200)
  login(@Body() dto: LoginDto, @ReqMeta() meta: RequestMeta): Promise<AuthResponse> {
    return this.auth.login(dto, meta);
  }

  @Public() @Throttle(AUTH_LIMIT) @Post('staff-login') @HttpCode(200)
  staffLogin(@Body() dto: StaffLoginDto, @ReqMeta() meta: RequestMeta): Promise<AuthResponse> {
    return this.auth.staffLogin(dto, meta);
  }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Post('refresh') @HttpCode(200)
  refresh(@Body() dto: RefreshDto, @ReqMeta() meta: RequestMeta): Promise<AuthResponse> {
    return this.auth.refresh(dto, meta);
  }

  @Public() @Post('logout') @HttpCode(204)
  async logout(@Body() dto: RefreshDto, @ReqMeta() meta: RequestMeta): Promise<void> {
    await this.auth.logout(dto, meta);
  }

  @ApiBearerAuth() @Roles(...USER_ROLES) @Get('me')
  me(@Req() req: AuthedRequest): Promise<AuthUser> {
    return this.auth.me(req.auth!.userId);
  }

  @ApiBearerAuth() @Roles(...USER_ROLES) @Post('change-password') @HttpCode(204)
  async changePassword(@Req() req: AuthedRequest, @Body() dto: ChangePasswordDto, @ReqMeta() meta: RequestMeta): Promise<void> {
    await this.auth.changePassword(req.auth!.userId, dto, meta);
  }
}

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, PasswordService, TokenService],
  exports: [PasswordService, TokenService],
})
export class AuthModule {}
