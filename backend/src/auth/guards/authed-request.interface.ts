import { Request } from 'express';
import type { UserDocument } from '../../users/schemas/user.schema';

export interface AuthedRequest extends Request {
  user: { userId: string; email: string; role: string; profile?: UserDocument };
}
