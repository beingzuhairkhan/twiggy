import { IsIn, IsArray, IsString, IsNumber, Min, Max, ArrayMaxSize, ArrayMinSize, MinLength, MaxLength } from 'class-validator';

export class EvalTokenDto {
  @IsIn(['veg', 'jain', 'eggetarian', 'nonveg'])
  diet!: 'veg' | 'jain' | 'eggetarian' | 'nonveg';

  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  allergens!: string[];

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city!: string;

  @IsNumber()
  @Min(100)
  @Max(10000000)
  budget!: number;
}
