import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { useContainer } from 'class-validator';
import { AppModule } from './app.module';
import { ConfiguredIoAdapter } from './common/adapters/socket-io.adapter';

/** Configuração comum ao main.ts e aos testes e2e. */
export function configureApp(app: INestApplication) {
  const config = app.get(ConfigService);

  const origins = config
    .get<string>('app.corsOrigin')
    .split(',')
    .map((origin) => origin.trim());

  app.enableCors({ origin: origins });
  app.useWebSocketAdapter(new ConfiguredIoAdapter(app, origins));

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  useContainer(app.select(AppModule), { fallbackOnErrors: true });

  return config;
}
