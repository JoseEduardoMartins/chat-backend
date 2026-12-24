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

  sendWelcome(to: string, name: string, securityCode: string) {
    return this.send(to, 'Bem-vindo ao Chat! Confirme seu e-mail', 'welcome', {
      name,
      securityCode,
    });
  }

  sendPasswordReset(to: string, name: string, securityCode: string) {
    return this.send(
      to,
      'Chat: código para redefinir a senha',
      'reset-password',
      {
        name,
        securityCode,
      },
    );
  }

  /** Sem SMTP configurado (dev), o código vai para o log em vez do e-mail. */
  private async send(
    to: string,
    subject: string,
    template: string,
    context: { name: string; securityCode: string },
  ) {
    if (!this.config.get<string>('mail.host')) {
      this.logger.warn(
        `SMTP não configurado — ${template} para ${to}, código: ${context.securityCode}`,
      );
      return;
    }

    await this.mailerService.sendMail({
      to,
      subject,
      template: `./${template}`,
      context,
    });
  }
}
