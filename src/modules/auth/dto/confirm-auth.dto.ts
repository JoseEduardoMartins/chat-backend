import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length } from 'class-validator';

export class ConfirmAuthDto {
  @ApiProperty({ required: true })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @Length(0, 150)
  email: string;

  @ApiProperty({ required: true })
  @IsString()
  @Length(6, 6)
  securityCode: string;
}
