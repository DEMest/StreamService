import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsIn, IsString, Length, Matches, ValidateIf } from 'class-validator';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';

export const products = ['assistant', 'secretary'] as const;
export type Product = typeof products[number];

// Версия тарифа фиксируется до обращения к ЮKassa. Для изменения условий нужен новый id.
export const plans = [
  { id: 'assistant-week', product: 'assistant', amountRub: 299, days: 7, answers: 100 },
  { id: 'assistant-month', product: 'assistant', amountRub: 999, days: 30, answers: 500 },
  { id: 'secretary-month', product: 'secretary', amountRub: 499, days: 30 },
] as const;
const planIds = plans.map(plan => plan.id);
const boardEntries = ['secretary', 'integration'] as const;
type PlanId = typeof planIds[number];

export function planFor(order: { product: string; planId: string | null }) {
  return plans.find(plan => plan.id === order.planId && plan.product === order.product);
}

export class TestPlanDto {
  @ApiProperty({ enum: planIds }) id: PlanId;
  @ApiProperty({ enum: products }) product: Product;
  @ApiProperty() amountRub: number;
  @ApiProperty() days: number;
  @ApiPropertyOptional() answers?: number;
}

export class TestPaymentInputDto {
  @ApiProperty({ enum: products })
  @IsIn(products)
  product: Product;

  @ApiPropertyOptional({ enum: planIds, description: 'По умолчанию первый тариф выбранного продукта.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(planIds)
  planId?: PlanId;

  @ApiPropertyOptional({ format: 'date-time', description: 'Подтверждённая граница доступа из формы продления.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsISO8601({ strict: true })
  renewFrom?: string;

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(EVENT_ID_PATTERN)
  eventId?: string;

  @ApiPropertyOptional({ enum: boardEntries })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(boardEntries)
  entry?: typeof boardEntries[number];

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

  @ApiPropertyOptional({ enum: planIds })
  planId?: PlanId;

  @ApiProperty({ enum: ['available', 'pending', 'succeeded', 'canceled'] })
  status: 'available' | 'pending' | 'succeeded' | 'canceled';

  @ApiPropertyOptional({ format: 'date-time', description: 'Уже оплаченный срок, в том числе при ожидании продления.' })
  validUntil?: string;

  @ApiPropertyOptional() answersRemaining?: number;
}

export class TestPaymentsDto {
  @ApiProperty({ deprecated: true, description: 'Цена от. Точная стоимость указана в plans.' }) amountRub: number;
  @ApiProperty({ deprecated: true }) secretaryDays: number;
  @ApiProperty() assistantConfigured: boolean;
  @ApiProperty({ type: [TestPlanDto] }) plans: readonly TestPlanDto[];
  @ApiProperty({ type: [TestProductDto] }) products: TestProductDto[];
}
