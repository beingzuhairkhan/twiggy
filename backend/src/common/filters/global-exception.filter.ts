import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { getRequestContext } from '../utils/request-context';
import { AppException } from '../exceptions/app-exception';
import { ERROR_CODES } from '../constants/error-codes';

interface ErrorBody {
  success: false;
  error: { code: string; message: string; requestId?: string; details?: unknown };
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestCtx = getRequestContext();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: string = ERROR_CODES.INTERNAL_ERROR;
    let message = 'An unexpected error occurred.';
    let details: unknown;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      code = exception.code;
      const body = exception.getResponse() as { message?: string; details?: unknown };
      message = body.message ?? exception.message;
      details = body.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const b = body as { code?: string; message?: string | string[]; error?: string };
        code = b.code ?? (status === HttpStatus.UNAUTHORIZED ? ERROR_CODES.UNAUTHORIZED : `HTTP_${status}`);
        message = Array.isArray(b.message) ? b.message.join('; ') : (b.message ?? b.error ?? exception.message);
      }
    } else if (exception instanceof Error) {
      this.logger.error(`Unhandled error on ${req.method} ${req.url}: ${exception.message}`, exception.stack);
    }

    if (status >= 500 && !(exception instanceof AppException)) {
      this.logger.error(
        `Server error ${req.method} ${req.url}: ${exception instanceof Error ? exception.message : 'unknown'}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const body: ErrorBody = {
      success: false,
      error: { code, message, requestId: requestCtx?.requestId, details },
    };
    res.status(status).json(body);
  }
}
