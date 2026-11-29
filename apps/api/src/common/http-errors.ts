import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@dineflow/shared';

/** Throw an API error with a stable machine-readable code. */
export function apiError(status: HttpStatus, code: ErrorCode, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

export const notFound = (what: string) => apiError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, `${what} not found`);
export const conflict = (code: ErrorCode, message: string) => apiError(HttpStatus.CONFLICT, code, message);
export const badRequest = (message: string) => apiError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, message);
export const forbidden = (message: string, code: ErrorCode = ErrorCode.FORBIDDEN) =>
  apiError(HttpStatus.FORBIDDEN, code, message);
