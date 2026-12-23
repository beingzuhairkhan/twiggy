import { IsString, IsInt, Min, Max, IsOptional, IsObject } from 'class-validator';

export class AddCartItemDto {
  @IsString()
  dishId!: string;

  @IsInt()
  @Min(1)
  @Max(10)
  quantity!: number;

  @IsOptional()
  @IsObject()
  customizations?: Record<string, string>;

  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class UpdateCartItemDto {
  @IsInt()
  @Min(0)
  @Max(10)
  quantity!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}
