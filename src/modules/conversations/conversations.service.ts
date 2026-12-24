import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, LessThan, Repository } from 'typeorm';
import { PublicUser, UsersService } from '../users/users.service';
import { ChatGateway } from './chat.gateway';
import { CreatePublicConversationDto } from './dto/conversation.dto';
import {
  ConversationMember,
  MemberRole,
} from './entities/conversation-member.entity';
import { Conversation, ConversationType } from './entities/conversation.entity';
import { Message } from './entities/message.entity';

export type MessageView = {
  id: number;
  conversationId: number;
  content: string | null;
  sender: { id: number; name: string };
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
};

export type ConversationSummary = {
  id: number;
  type: ConversationType;
  name: string;
  description: string | null;
  createdAt: Date;
  lastMessageAt: Date | null;
  memberCount: number;
  isMember: boolean;
  role: MemberRole | null;
  unreadCount: number;
  otherUser: PublicUser | null;
  lastMessage: MessageView | null;
};

export type ConversationDetail = ConversationSummary & {
  members: (PublicUser & { role: MemberRole })[];
};

const MAX_LISTED_MEMBERS = 200;

@Injectable()
export class ConversationsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly usersService: UsersService,
    private readonly gateway: ChatGateway,
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
    @InjectRepository(ConversationMember)
    private readonly members: Repository<ConversationMember>,
    @InjectRepository(Message)
    private readonly messages: Repository<Message>,
  ) {}

  // ---------------------------------------------------------------- listagem

  /** Conversas de que o usuário participa, da mais recente para a mais antiga. */
  async listMine(userId: number): Promise<ConversationSummary[]> {
    const memberships = await this.members.find({ where: { userId } });
    const ids = memberships.map((m) => m.conversationId);
    if (!ids.length) return [];

    const conversations = await this.conversations.findBy({ id: In(ids) });
    const summaries = await this.summarize(conversations, userId);

    return summaries.sort(
      (a, b) =>
        +(b.lastMessageAt ?? b.createdAt) - +(a.lastMessageAt ?? a.createdAt),
    );
  }

  /** Diretório de salas públicas (participando ou não). */
  async listPublic(userId: number, search?: string) {
    const query = this.conversations
      .createQueryBuilder('c')
      .where('c.type = :type', { type: ConversationType.PUBLIC })
      .orderBy('c.last_message_at IS NULL', 'ASC')
      .addOrderBy('c.last_message_at', 'DESC')
      .addOrderBy('c.created_at', 'DESC')
      .take(100);

    const term = search?.trim();
    if (term) {
      const like = `%${term.replace(/[%_\\]/g, '\\$&')}%`;
      query.andWhere('(c.name LIKE :like OR c.description LIKE :like)', {
        like,
      });
    }

    return this.summarize(await query.getMany(), userId);
  }

  async getDetail(userId: number, id: number): Promise<ConversationDetail> {
    const conversation = await this.findReadable(userId, id);
    const [summary] = await this.summarize([conversation], userId);

    const members = await this.members.find({
      where: { conversationId: id },
      relations: { user: true },
      order: { joinedAt: 'ASC' },
      take: MAX_LISTED_MEMBERS,
    });

    return {
      ...summary,
      members: members.map(({ user, role }) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        role,
      })),
    };
  }

  // ------------------------------------------------------------ salas públicas

  async createPublic(userId: number, dto: CreatePublicConversationDto) {
    const taken = await this.conversations
      .createQueryBuilder('c')
      .where('c.type = :type', { type: ConversationType.PUBLIC })
      .andWhere('LOWER(c.name) = LOWER(:name)', { name: dto.name })
      .getExists();
    if (taken)
      throw new ConflictException(['Já existe uma sala com esse nome']);

    const now = new Date();
    const conversation = await this.dataSource.transaction(async (manager) => {
      const created = await manager.save(
        manager.create(Conversation, {
          type: ConversationType.PUBLIC,
          name: dto.name,
          description: dto.description || null,
          createdById: userId,
          createdAt: now,
          lastMessageAt: null,
          directKey: null,
        }),
      );
      await manager.save(
        manager.create(ConversationMember, {
          conversationId: created.id,
          userId,
          role: MemberRole.OWNER,
          joinedAt: now,
        }),
      );
      return created;
    });

    this.gateway.addUserToConversation(userId, conversation.id);
    const [summary] = await this.summarize([conversation], userId);
    this.gateway.emitToUser(userId, 'conversation:upsert', summary);
    return summary;
  }

  async join(userId: number, id: number) {
    const conversation = await this.conversations.findOneBy({ id });
    if (!conversation || conversation.type !== ConversationType.PUBLIC)
      throw new NotFoundException(['Sala não encontrada']);

    await this.members
      .createQueryBuilder()
      .insert()
      .values({
        conversationId: id,
        userId,
        role: MemberRole.MEMBER,
        joinedAt: new Date(),
        lastReadMessageId: await this.latestMessageId(id),
      })
      .orIgnore()
      // Sem isso, quando o IGNORE pula a linha (já é membro) o TypeORM tenta
      // preencher o id da entidade e quebra com 500.
      .updateEntity(false)
      .execute();

    this.gateway.addUserToConversation(userId, id);
    const [summary] = await this.summarize([conversation], userId);
    this.gateway.emitToUser(userId, 'conversation:upsert', summary);
    this.gateway.emitToConversation(id, 'conversation:members', {
      conversationId: id,
      memberCount: summary.memberCount,
    });
    return summary;
  }

  async leave(userId: number, id: number) {
    const conversation = await this.conversations.findOneBy({ id });
    if (!conversation || conversation.type !== ConversationType.PUBLIC)
      throw new BadRequestException(['Só é possível sair de salas públicas']);

    await this.members.delete({ conversationId: id, userId });

    this.gateway.removeUserFromConversation(userId, id);
    this.gateway.emitToUser(userId, 'conversation:removed', {
      conversationId: id,
    });
    this.gateway.emitToConversation(id, 'conversation:members', {
      conversationId: id,
      memberCount: await this.members.countBy({ conversationId: id }),
    });
  }

  // --------------------------------------------------------- conversa privada

  /** Abre (ou reaproveita) a conversa privada com outro usuário. */
  async openDirect(userId: number, otherId: number) {
    if (userId === otherId)
      throw new BadRequestException(['Escolha outro usuário']);

    const other = await this.usersService.findPublicById(otherId);
    if (!other) throw new NotFoundException(['Usuário não encontrado']);

    const directKey = [userId, otherId].sort((a, b) => a - b).join(':');
    let conversation = await this.conversations.findOneBy({ directKey });

    if (!conversation) {
      try {
        conversation = await this.createDirect(userId, otherId, directKey);
      } catch (error) {
        // Os dois abriram ao mesmo tempo: a chave única segurou um deles.
        if ((error as { code?: string }).code !== 'ER_DUP_ENTRY') throw error;
        conversation = await this.conversations.findOneByOrFail({ directKey });
      }
    }

    for (const id of [userId, otherId])
      this.gateway.addUserToConversation(id, conversation.id);

    const [summary] = await this.summarize([conversation], userId);
    return summary;
  }

  private createDirect(userId: number, otherId: number, directKey: string) {
    const now = new Date();
    return this.dataSource.transaction(async (manager) => {
      const created = await manager.save(
        manager.create(Conversation, {
          type: ConversationType.DIRECT,
          name: null,
          description: null,
          createdById: userId,
          directKey,
          createdAt: now,
          lastMessageAt: null,
        }),
      );
      await manager.save(
        [userId, otherId].map((id) =>
          manager.create(ConversationMember, {
            conversationId: created.id,
            userId: id,
            role: MemberRole.MEMBER,
            joinedAt: now,
          }),
        ),
      );
      return created;
    });
  }

  // ---------------------------------------------------------------- mensagens

  async listMessages(
    userId: number,
    id: number,
    before?: number,
    limit = 50,
  ): Promise<{ items: MessageView[]; hasMore: boolean }> {
    await this.findReadable(userId, id);

    const rows = await this.messages.find({
      where: { conversationId: id, ...(before && { id: LessThan(before) }) },
      relations: { sender: true },
      order: { id: 'DESC' },
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).reverse().map(toMessageView);
    return { items, hasMore };
  }

  async sendMessage(userId: number, id: number, content: string) {
    const membership = await this.members.findOneBy({
      conversationId: id,
      userId,
    });
    if (!membership) {
      const isPublic = await this.conversations.existsBy({
        id,
        type: ConversationType.PUBLIC,
      });
      if (!isPublic) throw new NotFoundException(['Conversa não encontrada']);
      throw new ForbiddenException(['Entre na sala para enviar mensagens']);
    }

    const now = new Date();
    const message = await this.messages.save(
      this.messages.create({
        conversationId: id,
        senderId: userId,
        content,
        createdAt: now,
        editedAt: null,
        deletedAt: null,
      }),
    );

    await Promise.all([
      this.conversations.update({ id }, { lastMessageAt: now }),
      this.members.update(
        { id: membership.id },
        { lastReadMessageId: message.id },
      ),
    ]);

    const sender = await this.usersService.findPublicById(userId);
    const view = toMessageView({ ...message, sender } as Message);
    this.gateway.emitToConversation(id, 'message:new', view);
    return view;
  }

  async editMessage(userId: number, messageId: number, content: string) {
    const message = await this.findOwnMessage(userId, messageId);
    message.content = content;
    message.editedAt = new Date();
    await this.messages.save(message);

    const view = toMessageView(message);
    this.gateway.emitToConversation(
      message.conversationId,
      'message:updated',
      view,
    );
    return view;
  }

  async deleteMessage(userId: number, messageId: number) {
    const message = await this.findOwnMessage(userId, messageId);
    message.deletedAt = new Date();
    await this.messages.save(message);

    this.gateway.emitToConversation(
      message.conversationId,
      'message:updated',
      toMessageView(message),
    );
  }

  async markRead(userId: number, id: number, messageId?: number) {
    const membership = await this.members.findOneBy({
      conversationId: id,
      userId,
    });
    if (!membership) throw new NotFoundException(['Conversa não encontrada']);

    const latest = await this.latestMessageId(id);
    const target = Math.min(messageId ?? latest, latest);
    if (target > membership.lastReadMessageId) {
      await this.members.update(
        { id: membership.id },
        { lastReadMessageId: target },
      );
    }

    const unreadCount = await this.unreadCounts(userId, [id]);
    const payload = {
      conversationId: id,
      lastReadMessageId: Math.max(target, membership.lastReadMessageId),
      unreadCount: unreadCount.get(id) ?? 0,
    };
    this.gateway.emitToUser(userId, 'conversation:read', payload);
    return payload;
  }

  // ---------------------------------------------------------------- auxiliares

  /** Membro lê tudo; não membro só pré-visualiza salas públicas. */
  private async findReadable(userId: number, id: number) {
    const conversation = await this.conversations.findOneBy({ id });
    if (!conversation) throw new NotFoundException(['Conversa não encontrada']);
    if (conversation.type === ConversationType.PUBLIC) return conversation;

    const isMember = await this.members.existsBy({
      conversationId: id,
      userId,
    });
    if (!isMember) throw new NotFoundException(['Conversa não encontrada']);
    return conversation;
  }

  private async findOwnMessage(userId: number, messageId: number) {
    const message = await this.messages.findOne({
      where: { id: messageId },
      relations: { sender: true },
    });
    if (!message || message.deletedAt)
      throw new NotFoundException(['Mensagem não encontrada']);
    if (message.senderId !== userId)
      throw new ForbiddenException(['Só quem enviou pode alterar a mensagem']);
    return message;
  }

  private async latestMessageId(conversationId: number) {
    const row = await this.messages
      .createQueryBuilder('m')
      .select('MAX(m.id)', 'id')
      .where('m.conversation_id = :conversationId', { conversationId })
      .getRawOne<{ id: number | null }>();
    return Number(row?.id ?? 0);
  }

  private async unreadCounts(userId: number, ids: number[]) {
    if (!ids.length) return new Map<number, number>();

    const rows: { conversationId: number; total: string }[] =
      await this.dataSource.query(
        `SELECT cm.conversation_id AS conversationId, COUNT(m.id) AS total
           FROM conversation_member cm
           JOIN message m
             ON m.conversation_id = cm.conversation_id
            AND m.id > cm.last_read_message_id
            AND m.sender_id <> cm.user_id
            AND m.deleted_at IS NULL
          WHERE cm.user_id = ? AND cm.conversation_id IN (?)
          GROUP BY cm.conversation_id`,
        [userId, ids],
      );
    return new Map(
      rows.map((r) => [Number(r.conversationId), Number(r.total)]),
    );
  }

  /** Monta os resumos em poucas consultas, independente da quantidade. */
  private async summarize(
    conversations: Conversation[],
    userId: number,
  ): Promise<ConversationSummary[]> {
    if (!conversations.length) return [];
    const ids = conversations.map((c) => c.id);

    const [memberCounts, myMemberships, lastMessages, unread, directOthers] =
      await Promise.all([
        this.members
          .createQueryBuilder('cm')
          .select('cm.conversation_id', 'conversationId')
          .addSelect('COUNT(*)', 'total')
          .where('cm.conversation_id IN (:...ids)', { ids })
          .groupBy('cm.conversation_id')
          .getRawMany<{ conversationId: number; total: string }>(),
        this.members.findBy({ conversationId: In(ids), userId }),
        this.messages
          .createQueryBuilder('m')
          .leftJoinAndSelect('m.sender', 'sender')
          .where(
            `m.id IN (SELECT MAX(x.id) FROM message x
                       WHERE x.conversation_id IN (:...ids)
                       GROUP BY x.conversation_id)`,
            { ids },
          )
          .getMany(),
        this.unreadCounts(userId, ids),
        this.members.find({
          where: {
            conversationId: In(
              conversations
                .filter((c) => c.type === ConversationType.DIRECT)
                .map((c) => c.id)
                .concat(0),
            ),
          },
          relations: { user: true },
        }),
      ]);

    const countBy = new Map(
      memberCounts.map((r) => [Number(r.conversationId), Number(r.total)]),
    );
    const mineBy = new Map(myMemberships.map((m) => [m.conversationId, m]));
    const lastBy = new Map(lastMessages.map((m) => [m.conversationId, m]));
    const otherBy = new Map(
      directOthers
        .filter((m) => m.userId !== userId)
        .map((m) => [
          m.conversationId,
          { id: m.user.id, name: m.user.name, email: m.user.email },
        ]),
    );

    return conversations.map((c) => {
      const mine = mineBy.get(c.id);
      const otherUser = otherBy.get(c.id) ?? null;
      const last = lastBy.get(c.id);
      return {
        id: c.id,
        type: c.type,
        name:
          c.type === ConversationType.DIRECT
            ? otherUser?.name ?? 'Usuário removido'
            : c.name,
        description: c.description,
        createdAt: c.createdAt,
        lastMessageAt: c.lastMessageAt,
        memberCount: countBy.get(c.id) ?? 0,
        isMember: Boolean(mine),
        role: mine?.role ?? null,
        unreadCount: unread.get(c.id) ?? 0,
        otherUser,
        lastMessage: last ? toMessageView(last) : null,
      };
    });
  }
}

export function toMessageView(message: Message): MessageView {
  return {
    id: message.id,
    conversationId: message.conversationId,
    content: message.deletedAt ? null : message.content,
    sender: {
      id: message.sender?.id ?? message.senderId,
      name: message.sender?.name ?? '',
    },
    createdAt: message.createdAt,
    editedAt: message.editedAt,
    deletedAt: message.deletedAt,
  };
}
