import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = configureApp(app);

  const options = new DocumentBuilder()
    .setTitle('Chat API')
    .setDescription(
      'Sistema de mensagens instantâneas com NestJS e MySQL. Salas públicas, conversas privadas 1:1 e mensagens em tempo real (Socket.IO).',
    )
    .setVersion('1.0')
    .addApiKey(
      {
        type: 'apiKey',
        name: 'token',
        description: 'Token de acesso (também aceito: Authorization: Bearer).',
        in: 'header',
      },
      'token',
    )
    .build();

  SwaggerModule.setup('api', app, SwaggerModule.createDocument(app, options));

  await app.listen(config.get<number>('app.port'));
}
bootstrap();
