import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { useContainer } from 'class-validator';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ConfiguredIoAdapter } from './common/adapters/socket-io.adapter';

/** Configuração comum ao main.ts e aos testes e2e. */
export function configureApp(app: INestApplication) {
  const config = app.get(ConfigService);

  const origins = config
    .get<string>('app.corsOrigin')
    .split(',')
    .map((origin) => origin.trim());

  // Atrás de proxy (Render etc.), o IP real vem do X-Forwarded-For — usado no limite.
  if (config.get<boolean>('app.trustProxy'))
    app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // CSP fica de fora: a API só devolve JSON e o Swagger UI usa script inline.
  app.use(helmet({ contentSecurityPolicy: false }));
  app.enableCors({ origin: origins });
  app.useWebSocketAdapter(new ConfiguredIoAdapter(app, origins));

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  useContainer(app.select(AppModule), { fallbackOnErrors: true });

  return config;
}
