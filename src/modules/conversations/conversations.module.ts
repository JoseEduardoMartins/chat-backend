import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModule } from '../users/users.module';
import { ChatGateway } from './chat.gateway';
import {
  ConversationsController,
  MessagesController,
} from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { ConversationMember } from './entities/conversation-member.entity';
import { Conversation } from './entities/conversation.entity';
import { Message } from './entities/message.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([Conversation, ConversationMember, Message]),
    UserModule,
  ],
  controllers: [ConversationsController, MessagesController],
  providers: [ConversationsService, ChatGateway],
})
export class ConversationsModule {}
