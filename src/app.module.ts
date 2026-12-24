import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
//CONFIG
import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import mailConfig from './config/mail.config';
//MODULES
import { AuthModule } from './modules/auth/auth.module';
import { HealthController } from './modules/health/health.controller';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { MailModule } from './modules/mails/mail.module';
import { UserModule } from './modules/users/users.module';
//GUARDS
import { HttpThrottlerGuard } from './common/guards/http-throttler.guard';
//DECORATORS
import { ExistConstraint } from './common/decorators/is-exist.validator';
import { UniqueConstraint } from './common/decorators/is-unique.validator';

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: ['.env', '.env.production', '.env.development'],
      isGlobal: true,
      load: [appConfig, databaseConfig, mailConfig],
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) =>
        ({
          type: configService.get<string>('database.type'),
          host: configService.get<string>('database.host'),
          port: configService.get<number>('database.port'),
          database: configService.get<string>('database.name'),
          username: configService.get<string>('database.username'),
          password: configService.get<string>('database.userpassword'),
          // Datas sempre em UTC no banco, qualquer que seja o fuso do servidor.
          timezone: 'Z',
          autoLoadEntities: true,
          synchronize: true,
        }) as TypeOrmModuleOptions,
      inject: [ConfigService],
    }),
    // Limite geral por IP; as rotas de conta têm limites próprios mais baixos.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
      skipIf: () => process.env.THROTTLE_DISABLED === 'true',
    }),
    AuthModule,
    ConversationsModule,
    MailModule,
    UserModule,
  ],
  controllers: [HealthController],
  providers: [
    UniqueConstraint,
    ExistConstraint,
    { provide: APP_GUARD, useClass: HttpThrottlerGuard },
  ],
})
export class AppModule {}
