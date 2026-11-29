import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCode, type ApiErrorBody } from '@dineflow/shared';
import type { Response } from 'express';
import type { AuthedRequest } from './types/auth.types';

export interface MappedError {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
}

const STATUS_CODE: Record<number, ErrorCode> = {
  400: ErrorCode.VALIDATION_FAILED,
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  429: ErrorCode.TOO_MANY_REQUESTS,
  503: ErrorCode.SERVICE_UNAVAILABLE,
};

function sqlState(e: unknown): string | undefined {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = e.meta as Record<string, unknown> | undefined;
    if (typeof meta?.code === 'string' && /^[0-9A-Z]{5}$/.test(meta.code)) return meta.code;
  }
  const msg = e instanceof Error ? e.message : '';
  const m = /\b(?:code|Code|SQLSTATE)\W{0,4}([0-9A-Z]{5})\b/.exec(msg);
  if (m?.[1]) return m[1];
  if (/row-level security/i.test(msg)) return '42501';
  if (/violates check constraint/i.test(msg)) return '23514';
  return undefined;
}

export function mapException(e: unknown): MappedError {
  if (e instanceof HttpException) {
    const status = e.getStatus();
    const res = e.getResponse();
    const obj = typeof res === 'object' && res !== null ? (res as Record<string, unknown>) : {};
    const rawMessage = typeof res === 'string' ? res : (obj.message ?? e.message);
    const code = (typeof obj.code === 'string' ? obj.code : STATUS_CODE[status]) as ErrorCode | undefined;
    if (Array.isArray(rawMessage)) {
      return { status, code: code ?? ErrorCode.VALIDATION_FAILED, message: String(rawMessage[0] ?? 'Validation failed'), details: rawMessage };
    }
    return { status, code: code ?? ErrorCode.INTERNAL_ERROR, message: String(rawMessage) };
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === 'P2002') return { status: 409, code: ErrorCode.CONFLICT, message: 'A record with these values already exists' };
    if (e.code === 'P2003') return { status: 409, code: ErrorCode.CONFLICT, message: 'Operation conflicts with related records' };
    if (e.code === 'P2025') return { status: 404, code: ErrorCode.NOT_FOUND, message: 'Resource not found' };
    if (e.code === 'P2028') return { status: 503, code: ErrorCode.SERVICE_UNAVAILABLE, message: 'Database is busy, please retry' };
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError || e instanceof Prisma.PrismaClientUnknownRequestError) {
    switch (sqlState(e)) {
      case '23505':
        return { status: 409, code: ErrorCode.CONFLICT, message: 'A record with these values already exists' };
      case '23503':
        return { status: 409, code: ErrorCode.CONFLICT, message: 'Operation conflicts with related records' };
      case '23514':
        return { status: 400, code: ErrorCode.VALIDATION_FAILED, message: 'A value violates a data rule' };
      case '42501':
        return { status: 403, code: ErrorCode.FORBIDDEN, message: 'Operation not permitted' };
      case '40001':
      case '40P01':
        return { status: 503, code: ErrorCode.SERVICE_UNAVAILABLE, message: 'Concurrent update detected, please retry' };
      default:
        break;
    }
  }
  return { status: 500, code: ErrorCode.INTERNAL_ERROR, message: 'Internal server error' };
}

/** Global catch-all. Never forwards raw SQL, table names or stack traces to the client. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') return;
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<AuthedRequest>();
    const mapped = mapException(exception);
    if (mapped.status >= 500) {
      this.logger.error(
        `[${req.requestId ?? '-'}] ${req.method} ${req.url} -> ${mapped.status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }
    const body: ApiErrorBody = {
      statusCode: mapped.status,
      code: mapped.code,
      message: mapped.message,
      ...(mapped.details !== undefined ? { details: mapped.details } : {}),
      requestId: req.requestId,
    };
    res.status(mapped.status).json(body);
  }
}
