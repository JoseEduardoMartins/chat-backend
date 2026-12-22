import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Conversation } from './conversation.entity';

export enum MemberRole {
  OWNER = 'owner',
  MEMBER = 'member',
}

@Entity({ name: 'conversation_member', engine: 'InnoDB' })
@Index('UQ_conversation_member', ['conversationId', 'userId'], { unique: true })
export class ConversationMember {
  @PrimaryGeneratedColumn({ type: 'int', name: 'id' })
  id: number;

  @Column({ type: 'int', name: 'conversation_id' })
  conversationId: number;

  @ManyToOne(() => Conversation, (c) => c.members, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation?: Conversation;

  @Index()
  @Column({ type: 'int', name: 'user_id' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({
    type: 'enum',
    name: 'role',
    enum: MemberRole,
    default: MemberRole.MEMBER,
  })
  role: MemberRole;

  /** Última mensagem lida; as de id maior contam como não lidas. */
  @Column({ type: 'int', name: 'last_read_message_id', default: 0 })
  lastReadMessageId: number;

  @Column({ type: 'datetime', name: 'joined_at' })
  joinedAt: Date;
}
