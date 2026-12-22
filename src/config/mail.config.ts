import { registerAs } from '@nestjs/config';

export default registerAs('mail', () => ({
  from: process.env.MAIL_FROM || 'Chat <no-reply@chat.local>',
  host: process.env.MAIL_HOST || '',
  port: Number(process.env.MAIL_PORT) || 2525,
  user: process.env.MAIL_USER || '',
  password: process.env.MAIL_PASSWORD || '',
}));
