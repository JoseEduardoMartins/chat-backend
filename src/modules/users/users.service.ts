import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomInt } from 'crypto';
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
      .addSelect([
        'user.password',
        'user.securityCode',
        'user.securityCodeExpiresAt',
        'user.securityCodeAttempts',
      ])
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
      securityCodeExpiresAt: codeExpiry(),
      securityCodeAttempts: 0,
      isActived: true,
      isVerified: false,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    const { id } = await this.userRepository.save(user);
    return { id };
  }

  /** Gera um código novo (descarta o anterior e zera as tentativas). */
  async issueSecurityCode(id: number) {
    const securityCode = generateSecurityCode();
    await this.userRepository.update(
      { id },
      {
        securityCode,
        securityCodeExpiresAt: codeExpiry(),
        securityCodeAttempts: 0,
        updatedAt: new Date(),
      },
    );
    return securityCode;
  }

  /** Conta um erro; no limite, o código deixa de valer. Retorna as tentativas. */
  async registerWrongCode(user: User) {
    const attempts = (user.securityCodeAttempts ?? 0) + 1;
    await this.userRepository.update(
      { id: user.id },
      attempts >= MAX_CODE_ATTEMPTS
        ? clearedCode()
        : { securityCodeAttempts: attempts },
    );
    return attempts;
  }

  async markVerified(id: number) {
    await this.userRepository.update(
      { id },
      { ...clearedCode(), isVerified: true, updatedAt: new Date() },
    );
  }

  async updatePassword(id: number, password: string) {
    await this.userRepository.update(
      { id },
      {
        ...clearedCode(),
        password: await hashPassword(password),
        updatedAt: new Date(),
      },
    );
  }
}

export const MAX_CODE_ATTEMPTS = 5;
const CODE_TTL_MS = 15 * 60 * 1000;

export const generateSecurityCode = () => String(randomInt(100000, 1000000));

const codeExpiry = () => new Date(Date.now() + CODE_TTL_MS);

const clearedCode = () => ({
  securityCode: null,
  securityCodeExpiresAt: null,
  securityCodeAttempts: 0,
});
