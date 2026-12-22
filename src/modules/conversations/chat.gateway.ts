import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { JwtPayload } from '../../common/guards/jwt-auth.guard';
import { PublicUser, UsersService } from '../users/users.service';
import { ConversationMember } from './entities/conversation-member.entity';
import { Conversation, ConversationType } from './entities/conversation.entity';

type ChatSocket = Socket & { data: { user?: PublicUser } };

const convRoom = (id: number) => `conv:${id}`;
const userRoom = (id: number) => `user:${id}`;

const toId = (value: unknown): number | null => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

/**
 * Canal em tempo real. Cada socket entra na sala do próprio usuário
 * (user:<id>) e na de cada conversa de que participa (conv:<id>).
 * Salas públicas podem ser "assistidas" sem entrar, para a pré-visualização.
 */
@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  private server: Namespace;

  /** userId -> quantidade de sockets abertos (abas/dispositivos). */
  private readonly online = new Map<number, number>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    @InjectRepository(ConversationMember)
    private readonly members: Repository<ConversationMember>,
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
  ) {}

  async handleConnection(client: ChatSocket) {
    try {
      const token =
        client.handshake.auth?.token ?? client.handshake.headers?.token;
      const payload = await this.jwtService.verifyAsync<JwtPayload>(
        String(token ?? ''),
      );
      const user = await this.usersService.findPublicById(payload.sub);
      if (!user) throw new Error('Usuário não encontrado');

      const memberships = await this.members.find({
        select: { conversationId: true },
        where: { userId: user.id },
      });

      // O cliente pode ter caído enquanto as consultas rodavam.
      if (!client.connected) return;

      client.data.user = user;
      client.join([
        userRoom(user.id),
        ...memberships.map((m) => convRoom(m.conversationId)),
      ]);

      const count = (this.online.get(user.id) ?? 0) + 1;
      this.online.set(user.id, count);
      if (count === 1)
        client.broadcast.emit('presence:online', { userId: user.id });

      client.emit('presence:list', { userIds: [...this.online.keys()] });
    } catch {
      client.emit('auth:error', {
        message: 'Sessão expirada, entre novamente',
      });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: ChatSocket) {
    const user = client.data.user;
    if (!user) return;

    const count = (this.online.get(user.id) ?? 1) - 1;
    if (count > 0) {
      this.online.set(user.id, count);
      return;
    }
    this.online.delete(user.id);
    this.server.emit('presence:offline', { userId: user.id });
  }

  @SubscribeMessage('conversation:watch')
  async watch(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() body: { conversationId?: unknown },
  ) {
    const id = toId(body?.conversationId);
    if (!client.data.user || !id) return { ok: false };

    const isPublic = await this.conversations.exists({
      where: { id, type: ConversationType.PUBLIC },
    });
    if (!isPublic) return { ok: false };

    client.join(convRoom(id));
    return { ok: true };
  }

  @SubscribeMessage('conversation:unwatch')
  async unwatch(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() body: { conversationId?: unknown },
  ) {
    const id = toId(body?.conversationId);
    const user = client.data.user;
    if (!user || !id) return { ok: false };

    const isMember = await this.members.exists({
      where: { conversationId: id, userId: user.id },
    });
    if (!isMember) client.leave(convRoom(id));
    return { ok: true };
  }

  @SubscribeMessage('typing')
  async typing(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() body: { conversationId?: unknown; isTyping?: unknown },
  ) {
    const id = toId(body?.conversationId);
    const user = client.data.user;
    if (!user || !id) return;

    const isMember = await this.members.exists({
      where: { conversationId: id, userId: user.id },
    });
    if (!isMember) return;

    client.to(convRoom(id)).emit('typing', {
      conversationId: id,
      user: { id: user.id, name: user.name },
      isTyping: body.isTyping !== false,
    });
  }

  emitToConversation(conversationId: number, event: string, payload: unknown) {
    this.server.to(convRoom(conversationId)).emit(event, payload);
  }

  emitToUser(userId: number, event: string, payload: unknown) {
    this.server.to(userRoom(userId)).emit(event, payload);
  }

  /** Coloca todos os sockets do usuário na sala da conversa. */
  addUserToConversation(userId: number, conversationId: number) {
    this.server.in(userRoom(userId)).socketsJoin(convRoom(conversationId));
  }

  removeUserFromConversation(userId: number, conversationId: number) {
    this.server.in(userRoom(userId)).socketsLeave(convRoom(conversationId));
  }

  isOnline(userId: number) {
    return this.online.has(userId);
  }
}
