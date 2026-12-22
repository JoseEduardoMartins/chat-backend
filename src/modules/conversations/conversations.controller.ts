import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ConversationsService } from './conversations.service';
import {
  CreatePublicConversationDto,
  ListMessagesDto,
  MarkReadDto,
  OpenDirectConversationDto,
  SearchConversationDto,
  SendMessageDto,
} from './dto/conversation.dto';

@ApiTags('Conversation')
@ApiSecurity('token')
@UseGuards(JwtAuthGuard)
@Controller('conversations')
export class ConversationsController {
  constructor(private readonly service: ConversationsService) {}

  @ApiOperation({ description: 'Conversas de que o usuário participa.' })
  @Get()
  listMine(@CurrentUser() user: AuthUser) {
    return this.service.listMine(user.id);
  }

  @ApiOperation({ description: 'Diretório de salas públicas.' })
  @Get('public')
  listPublic(
    @CurrentUser() user: AuthUser,
    @Query() query: SearchConversationDto,
  ) {
    return this.service.listPublic(user.id, query.search);
  }

  @ApiOperation({ description: 'Cria uma sala pública (quem cria já entra).' })
  @Post('public')
  createPublic(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePublicConversationDto,
  ) {
    return this.service.createPublic(user.id, dto);
  }

  @ApiOperation({ description: 'Abre ou reaproveita a conversa privada.' })
  @Post('direct')
  openDirect(
    @CurrentUser() user: AuthUser,
    @Body() dto: OpenDirectConversationDto,
  ) {
    return this.service.openDirect(user.id, dto.userId);
  }

  @ApiOperation({ description: 'Detalhes e participantes da conversa.' })
  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.service.getDetail(user.id, id);
  }

  @ApiOperation({ description: 'Entrar em uma sala pública.' })
  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  join(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.service.join(user.id, id);
  }

  @ApiOperation({ description: 'Sair de uma sala pública.' })
  @Post(':id/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  leave(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.service.leave(user.id, id);
  }

  @ApiOperation({ description: 'Mensagens, da mais antiga para a mais nova.' })
  @Get(':id/messages')
  listMessages(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query() query: ListMessagesDto,
  ) {
    return this.service.listMessages(user.id, id, query.before, query.limit);
  }

  @ApiOperation({ description: 'Envia mensagem (entregue também via socket).' })
  @Post(':id/messages')
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SendMessageDto,
  ) {
    return this.service.sendMessage(user.id, id, dto.content);
  }

  @ApiOperation({ description: 'Marca a conversa como lida.' })
  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  markRead(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MarkReadDto,
  ) {
    return this.service.markRead(user.id, id, dto.messageId);
  }
}

@ApiTags('Message')
@ApiSecurity('token')
@UseGuards(JwtAuthGuard)
@Controller('messages')
export class MessagesController {
  constructor(private readonly service: ConversationsService) {}

  @ApiOperation({ description: 'Edita a própria mensagem.' })
  @Patch(':id')
  edit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SendMessageDto,
  ) {
    return this.service.editMessage(user.id, id, dto.content);
  }

  @ApiOperation({ description: 'Apaga a própria mensagem.' })
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.service.deleteMessage(user.id, id);
  }
}
