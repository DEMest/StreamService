import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsString, Length } from 'class-validator';

export const products = ['assistant', 'secretary'] as const;
export type Product = typeof products[number];

export class TestPaymentInputDto {
  @ApiProperty({ enum: products })
  @IsIn(products)
  product: Product;

  @ApiProperty()
  @IsString() @Length(1, 128)
  expectedOrgId: string;
}

export class TestCheckoutDto {
  @ApiPropertyOptional({ format: 'uri', description: 'Если платёж уже завершён, обновите статус без перехода.' })
  confirmationUrl?: string;
}

export class TestProductDto {
  @ApiProperty({ enum: products })
  product: Product;

  @ApiProperty({ enum: ['available', 'pending', 'succeeded', 'canceled'] })
  status: 'available' | 'pending' | 'succeeded' | 'canceled';

  @ApiPropertyOptional({ format: 'date-time' })
  validUntil?: string;
}

export class TestPaymentsDto {
  @ApiProperty() amountRub: number;
  @ApiProperty() assistantConfigured: boolean;
  @ApiProperty() secretaryDays: number;
  @ApiProperty({ type: [TestProductDto] }) products: TestProductDto[];
}
