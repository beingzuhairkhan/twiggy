import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { runWithRequestContext } from '../utils/request-context';

@Injectable()
export class RequestIdInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
    const traceId = req.headers['x-trace-id'] as string | undefined;
    (req as Request & { requestId?: string }).requestId = requestId;
    return new Observable((subscriber) => {
      return runWithRequestContext({ requestId, traceId }, () =>
        next.handle().subscribe(subscriber),
      );
    });
  }
}
