import { BadRequestException } from '@nestjs/common';
import { validationSchema } from './validation.schema';

export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const { error, value } = validationSchema.validate(config, { allowUnknown: true });
  if (error) {
    throw new BadRequestException(`Invalid environment configuration: ${error.message}`);
  }
  return value;
}
