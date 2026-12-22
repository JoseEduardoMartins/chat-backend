import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Length } from 'class-validator';

export class SearchUserDto {
  @ApiProperty({ required: false, description: 'Trecho do nome ou e-mail' })
  @IsOptional()
  @IsString()
  @Length(0, 150)
  search?: string;
}
