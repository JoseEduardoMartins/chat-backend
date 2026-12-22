import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { hashPassword } from '../../common/helpers/crypto';
import { CreateUserDto } from './dto/create-user.dto';
import { User } from './entities/user.entity';

export type PublicUser = Pick<User, 'id' | 'name' | 'email'>;

const PUBLIC_FIELDS: (keyof User)[] = ['id', 'name', 'email'];

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
  ) {}

  /** Inclui os campos sensíveis (senha e código), só para autenticação. */
  findByEmailWithSecrets(email: string): Promise<User | null> {
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect(['user.password', 'user.securityCode'])
      .where('user.email = :email', { email: email.trim().toLowerCase() })
      .getOne();
  }

  findPublicById(id: number): Promise<PublicUser | null> {
    return this.userRepository.findOne({
      select: PUBLIC_FIELDS,
      where: { id, isDeleted: false },
    });
  }

  /** Usuários verificados e ativos para iniciar conversa, sem o próprio. */
  search(term: string | undefined, excludeId: number): Promise<PublicUser[]> {
    const query = this.userRepository
      .createQueryBuilder('user')
      .select(['user.id', 'user.name', 'user.email'])
      .where('user.id <> :excludeId', { excludeId })
      .andWhere('user.isVerified = true')
      .andWhere('user.isActived = true')
      .andWhere('user.isDeleted = false')
      .orderBy('user.name', 'ASC')
      .take(20);

    const trimmed = term?.trim();
    if (trimmed) {
      const like = `%${trimmed.replace(/[%_\\]/g, '\\$&')}%`;
      query.andWhere(
        new Brackets((qb) =>
          qb
            .where('user.name LIKE :like', { like })
            .orWhere('user.email LIKE :like', { like }),
        ),
      );
    }

    return query.getMany();
  }

  async create(dto: CreateUserDto & { securityCode: string }) {
    const now = new Date();
    const user = this.userRepository.create({
      ...dto,
      password: await hashPassword(dto.password),
      isActived: true,
      isVerified: false,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    const { id } = await this.userRepository.save(user);
    return { id };
  }

  async markVerified(id: number) {
    await this.userRepository.update(
      { id },
      { securityCode: null, isVerified: true, updatedAt: new Date() },
    );
  }
}
