import { HttpException, HttpStatus } from '@nestjs/common';

export class TooManyRequestsException extends HttpException {
  constructor(retryAfterSec: number) {
    super(
      {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please retry later.',
        retryAfterSec,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
