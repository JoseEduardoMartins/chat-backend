import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreatePublicConversationDto {
  @ApiProperty({ example: 'Futebol' })
  @Transform(trim)
  @IsString()
  @Length(2, 60)
  name: string;

  @ApiProperty({ required: false, example: 'Resenha dos jogos da rodada' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @Length(0, 280)
  description?: string;
}

export class SearchConversationDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(0, 60)
  search?: string;
}

export class OpenDirectConversationDto {
  @ApiProperty({ description: 'Usuário com quem conversar' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId: number;
}

export class SendMessageDto {
  @ApiProperty({ example: 'Olá!' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'A mensagem não pode ficar vazia' })
  @Length(1, 4000)
  content: string;
}

export class ListMessagesDto {
  @ApiProperty({ required: false, description: 'Mensagens com id menor que' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  @ApiProperty({ required: false, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class MarkReadDto {
  @ApiProperty({ required: false, description: 'Padrão: a última mensagem' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  messageId?: number;
}
