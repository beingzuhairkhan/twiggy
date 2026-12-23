import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { getRequestContext } from '../utils/request-context';
import pino from 'pino';
import { ConfigReader, getEnv } from '../../config/env.helper';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger: pino.Logger;

  constructor(config: ConfigReader) {
    this.logger = pino({ level: getEnv(config, 'LOG_LEVEL', 'info') });
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const start = Date.now();
    return next.handle().pipe(
      tap({
        next: () => {
          this.log(req, res, Date.now() - start);
        },
        error: (err: Error & { status?: number }) => {
          this.log(req, res, Date.now() - start, err);
        },
      }),
    );
  }

  private log(req: Request, res: Response, durationMs: number, err?: Error): void {
    const ctx = getRequestContext();
    const meta = {
      requestId: ctx?.requestId,
      method: req.method,
      path: req.originalUrl?.split('?')[0],
      status: res.statusCode,
      durationMs,
      userId: ctx?.userId ?? (req as Request & { user?: { userId?: string; sub?: string } }).user?.userId
        ?? (req as Request & { user?: { sub?: string } }).user?.sub,
    };
    if (err) {
      this.logger.error({
        ...meta,
        errorCode: (err as { code?: string }).code ?? `HTTP_${(err as { status?: number }).status ?? 500}`,
      }, 'http_request_failed');
    } else {
      this.logger.info(meta, 'http_request');
    }
  }
}
