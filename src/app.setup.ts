import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { useContainer } from 'class-validator';
import { AppModule } from './app.module';

/** Configuração comum ao main.ts e aos testes e2e. */
export function configureApp(app: INestApplication) {
  const config = app.get(ConfigService);

  app.enableCors({
    origin: config.get<string>('app.corsOrigin').split(','),
  });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  useContainer(app.select(AppModule), { fallbackOnErrors: true });

  return config;
}
