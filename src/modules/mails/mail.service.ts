import { MailerService } from '@nestjs-modules/mailer';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private mailerService: MailerService,
    private config: ConfigService,
  ) {}

  /** Sem SMTP configurado (dev), o código vai para o log em vez do e-mail. */
  async sendWelcome(to: string, name: string, securityCode: string) {
    if (!this.config.get<string>('mail.host')) {
      this.logger.warn(
        `SMTP não configurado — código de confirmação de ${to}: ${securityCode}`,
      );
      return;
    }

    await this.mailerService.sendMail({
      to,
      subject: 'Bem-vindo ao Chat! Confirme seu e-mail',
      template: './welcome',
      context: { name, securityCode },
    });
  }
}
