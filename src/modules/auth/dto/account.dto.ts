import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, Matches } from 'class-validator';

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class EmailDto {
  @ApiProperty({ required: true })
  @Transform(normalizeEmail)
  @IsEmail()
  @Length(0, 150)
  email: string;
}

export class ResetPasswordDto extends EmailDto {
  @ApiProperty({ required: true })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'O código tem 6 números' })
  securityCode: string;

  @ApiProperty({ required: true })
  @IsString()
  @Length(8, 72)
  password: string;
}
