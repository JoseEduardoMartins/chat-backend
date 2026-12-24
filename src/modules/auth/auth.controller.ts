import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { comparePassword } from '../../common/helpers/crypto';
import {
  AuthUser,
  JwtAuthGuard,
  JwtPayload,
} from '../../common/guards/jwt-auth.guard';
import { User } from '../users/entities/user.entity';
import { MailService } from '../mails/mail.service';
import {
  generateSecurityCode,
  MAX_CODE_ATTEMPTS,
  UsersService,
} from '../users/users.service';
import { EmailDto, ResetPasswordDto } from './dto/account.dto';
import { ConfirmAuthDto } from './dto/confirm-auth.dto';
import { SignInAuthDto } from './dto/sign-in-auth.dto';
import { SignUpAuthDto } from './dto/sign-up-auth.dto';

const INVALID_CREDENTIALS = 'E-mail ou senha inválidos';
const MINUTE = 60_000;

/** Limites por IP: login e código aceitam erros de digitação, não força bruta. */
const LIMIT = {
  signIn: { default: { limit: 10, ttl: MINUTE } },
  code: { default: { limit: 10, ttl: 10 * MINUTE } },
  email: { default: { limit: 5, ttl: 10 * MINUTE } },
};

const sameCode = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private jwtService: JwtService,
    private mailService: MailService,
    private usersService: UsersService,
  ) {}

  private signToken(user: { id: number; email: string }) {
    const payload: JwtPayload = { sub: user.id, email: user.email };
    return this.jwtService.signAsync(payload);
  }

  /** E-mail em segundo plano: a resposta não espera nem revela falha de envio. */
  private deliver(send: Promise<void>) {
    send.catch((error: Error) =>
      this.logger.error(`Falha ao enviar e-mail: ${error.message}`),
    );
  }

  /** Valida o código: expirado, errado (conta tentativa) ou certo. */
  private async checkCode(user: User, securityCode: string) {
    const expired =
      !user.securityCode ||
      !user.securityCodeExpiresAt ||
      user.securityCodeExpiresAt.getTime() < Date.now();
    if (expired)
      throw new BadRequestException(['Código expirado. Peça um novo código.']);

    if (sameCode(user.securityCode, securityCode)) return;

    const attempts = await this.usersService.registerWrongCode(user);
    if (attempts >= MAX_CODE_ATTEMPTS)
      throw new BadRequestException([
        'Muitas tentativas erradas. Peça um novo código.',
      ]);
    throw new BadRequestException(['Código inválido']);
  }

  @ApiOperation({ description: 'Autenticar usuário.' })
  @Throttle(LIMIT.signIn)
  @Post('sign-in')
  @HttpCode(HttpStatus.OK)
  async signIn(@Body() { email, password }: SignInAuthDto) {
    const user = await this.usersService.findByEmailWithSecrets(email);

    if (!user || !(await comparePassword(password, user.password)))
      throw new UnauthorizedException([INVALID_CREDENTIALS]);

    if (user.isDeleted || !user.isActived)
      throw new UnauthorizedException(['Usuário desativado']);

    if (!user.isVerified)
      throw new UnauthorizedException({
        statusCode: HttpStatus.UNAUTHORIZED,
        error: 'Unauthorized',
        code: 'EMAIL_NOT_VERIFIED',
        message: ['Confirme seu e-mail antes de entrar'],
      });

    return {
      token: await this.signToken(user),
      user: { id: user.id, name: user.name, email: user.email },
    };
  }

  @ApiOperation({ description: 'Registrar usuário.' })
  @Throttle(LIMIT.email)
  @Post('sign-up')
  @HttpCode(HttpStatus.CREATED)
  async signUp(@Body() dto: SignUpAuthDto) {
    const securityCode = generateSecurityCode();
    const response = await this.usersService.create({ ...dto, securityCode });

    this.deliver(
      this.mailService.sendWelcome(dto.email, dto.name, securityCode),
    );

    return response;
  }

  @ApiOperation({ description: 'Confirmar e-mail do usuário.' })
  @Throttle(LIMIT.code)
  @Post('confirm-sign-up')
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirm(@Body() { email, securityCode }: ConfirmAuthDto) {
    const user = await this.usersService.findByEmailWithSecrets(email);

    if (!user) throw new NotFoundException(['E-mail não encontrado']);
    if (user.isVerified) return;

    await this.checkCode(user, securityCode);
    await this.usersService.markVerified(user.id);
  }

  @ApiOperation({
    description:
      'Reenvia o código de confirmação. Responde 204 mesmo se o e-mail não existir.',
  })
  @Throttle(LIMIT.email)
  @Post('resend-code')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resendCode(@Body() { email }: EmailDto) {
    const user = await this.usersService.findByEmailWithSecrets(email);
    if (!user || user.isVerified || user.isDeleted) return;

    const securityCode = await this.usersService.issueSecurityCode(user.id);
    this.deliver(
      this.mailService.sendWelcome(user.email, user.name, securityCode),
    );
  }

  @ApiOperation({
    description:
      'Envia o código para redefinir a senha. Responde 204 mesmo se o e-mail não existir.',
  })
  @Throttle(LIMIT.email)
  @Post('forgot-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async forgotPassword(@Body() { email }: EmailDto) {
    const user = await this.usersService.findByEmailWithSecrets(email);
    if (!user || !user.isVerified || user.isDeleted || !user.isActived) return;

    const securityCode = await this.usersService.issueSecurityCode(user.id);
    this.deliver(
      this.mailService.sendPasswordReset(user.email, user.name, securityCode),
    );
  }

  @ApiOperation({ description: 'Redefine a senha com o código recebido.' })
  @Throttle(LIMIT.code)
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(
    @Body() { email, securityCode, password }: ResetPasswordDto,
  ) {
    const user = await this.usersService.findByEmailWithSecrets(email);
    // Mesmo erro de "expirado" para e-mail inexistente: não revela quem tem conta.
    if (!user || !user.isVerified)
      throw new BadRequestException(['Código expirado. Peça um novo código.']);

    await this.checkCode(user, securityCode);
    await this.usersService.updatePassword(user.id, password);
  }

  @ApiOperation({ description: 'Dados do usuário logado e token renovado.' })
  @ApiSecurity('token')
  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me(@CurrentUser() auth: AuthUser) {
    const user = await this.usersService.findPublicById(auth.id);
    if (!user) throw new UnauthorizedException(['Usuário não encontrado']);

    return { user, token: await this.signToken(user) };
  }
}
