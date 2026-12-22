import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { ConversationMember } from './conversation-member.entity';

export enum ConversationType {
  PUBLIC = 'public',
  DIRECT = 'direct',
}

@Entity({ name: 'conversation', engine: 'InnoDB' })
export class Conversation {
  @PrimaryGeneratedColumn({ type: 'int', name: 'id' })
  id: number;

  @Column({ type: 'enum', name: 'type', enum: ConversationType })
  type: ConversationType;

  /** Só salas públicas têm nome; a conversa privada usa o nome do outro usuário. */
  @Column({ type: 'varchar', name: 'name', length: 60, nullable: true })
  name: string | null;

  @Column({ type: 'varchar', name: 'description', length: 280, nullable: true })
  description: string | null;

  @Column({ type: 'int', name: 'created_by_id', nullable: true })
  createdById: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_id' })
  createdBy?: User;

  /** "menorId:maiorId" — garante uma única conversa privada por par. */
  @Column({
    type: 'varchar',
    name: 'direct_key',
    length: 40,
    nullable: true,
    unique: true,
  })
  directKey: string | null;

  @Column({ type: 'datetime', name: 'created_at' })
  createdAt: Date;

  @Column({ type: 'datetime', name: 'last_message_at', nullable: true })
  lastMessageAt: Date | null;

  @OneToMany(() => ConversationMember, (member) => member.conversation)
  members?: ConversationMember[];
}
