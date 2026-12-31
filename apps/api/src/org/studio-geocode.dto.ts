import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { StudioEventQueryDto } from './studio-event.dto';

export class StudioGeocodeQueryDto extends StudioEventQueryDto {
  @ApiProperty({ maxLength: 320, description: 'Город и адрес места проведения.' })
  @IsString() @Matches(/\S/) @MaxLength(320)
  q: string;
}

export class StudioGeocodeResultDto {
  @ApiProperty() label: string;
  @ApiProperty() lat: number;
  @ApiProperty() lng: number;
}
