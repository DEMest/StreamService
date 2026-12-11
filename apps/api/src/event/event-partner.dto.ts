import { ApiProperty } from '@nestjs/swagger';

export class EventPartnerDto {
  @ApiProperty({ description: 'Строка текста о партнёре турнира.' })
  text: string;

  @ApiProperty({ description: 'Ссылка на сайт партнёра или канал на платформе.' })
  link: string;

  @ApiProperty({ description: 'Адрес логотипа на платформе.' })
  logoUrl: string;
}
