import {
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
import { randomInt } from 'crypto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { comparePassword } from '../../common/helpers/crypto';
import {
  AuthUser,
  JwtAuthGuard,
  JwtPayload,
} from '../../common/guards/jwt-auth.guard';
import { MailService } from '../mails/mail.service';
import { UsersService } from '../users/users.service';
import { ConfirmAuthDto } from './dto/confirm-auth.dto';
import { SignInAuthDto } from './dto/sign-in-auth.dto';
import { SignUpAuthDto } from './dto/sign-up-auth.dto';

const INVALID_CREDENTIALS = 'E-mail ou senha inválidos';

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

  @ApiOperation({ description: 'Autenticar usuário.' })
  @Post('sign-in')
  @HttpCode(HttpStatus.OK)
  async signIn(@Body() { email, password }: SignInAuthDto) {
    const user = await this.usersService.findByEmailWithSecrets(email);

    if (!user || !(await comparePassword(password, user.password)))
      throw new UnauthorizedException([INVALID_CREDENTIALS]);

    if (user.isDeleted || !user.isActived)
      throw new UnauthorizedException(['Usuário desativado']);

    if (!user.isVerified)
      throw new UnauthorizedException(['Confirme seu e-mail antes de entrar']);

    return {
      token: await this.signToken(user),
      user: { id: user.id, name: user.name, email: user.email },
    };
  }

  @ApiOperation({ description: 'Registrar usuário.' })
  @Post('sign-up')
  @HttpCode(HttpStatus.CREATED)
  async signUp(@Body() dto: SignUpAuthDto) {
    const securityCode = String(randomInt(100000, 1000000));
    const response = await this.usersService.create({ ...dto, securityCode });

    this.mailService
      .sendWelcome(dto.email, dto.name, securityCode)
      .catch((error: Error) =>
        this.logger.error(`Falha ao enviar e-mail: ${error.message}`),
      );

    return response;
  }

  @ApiOperation({ description: 'Confirmar e-mail do usuário.' })
  @Post('confirm-sign-up')
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirm(@Body() { email, securityCode }: ConfirmAuthDto) {
    const user = await this.usersService.findByEmailWithSecrets(email);

    if (!user) throw new NotFoundException(['E-mail não encontrado']);
    if (user.isVerified) return;

    if (user.securityCode !== securityCode)
      throw new UnauthorizedException(['Código inválido']);

    await this.usersService.markVerified(user.id);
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
