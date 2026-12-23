import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from '../constants/error-codes';

export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, status: HttpStatus, details?: Record<string, unknown>) {
    super({ code, message, details }, status);
    this.code = code;
    this.details = details;
  }
}

export class DomainError extends AppException {
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(code, message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }
}

export class UnauthorizedError extends AppException {
  constructor(code: ErrorCode, message = 'Authentication required') {
    super(code, message, HttpStatus.UNAUTHORIZED);
  }
}

export class NotFoundError extends AppException {
  constructor(code: ErrorCode, message: string) {
    super(code, message, HttpStatus.NOT_FOUND);
  }
}

export class ConflictError extends AppException {
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(code, message, HttpStatus.CONFLICT, details);
  }
}
