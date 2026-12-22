import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

export async function createApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  // Limpa as tabelas entre suítes (ordem não importa com FK desligada).
  const dataSource = app.get(DataSource);
  await dataSource.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const { tableName } of dataSource.entityMetadatas) {
    await dataSource.query(`TRUNCATE TABLE \`${tableName}\``);
  }
  await dataSource.query('SET FOREIGN_KEY_CHECKS = 1');

  return app;
}

let counter = 0;

export type TestUser = {
  id: number;
  name: string;
  email: string;
  token: string;
};

/** Cadastra, confirma (lendo o código no banco) e entra. */
export async function createUser(
  app: INestApplication,
  name = 'Usuário',
): Promise<TestUser> {
  counter += 1;
  const email = `user${Date.now()}${counter}@test.com`;
  const password = 'senha-forte-123';
  const server = app.getHttpServer();

  const signUp = await request(server)
    .post('/auth/sign-up')
    .send({
      name,
      email,
      password,
      phone: `4899999${String(counter).padStart(4, '0')}`,
    })
    .expect(201);

  const [{ security_code }] = await app
    .get(DataSource)
    .query('SELECT security_code FROM user WHERE id = ?', [signUp.body.id]);

  await request(server)
    .post('/auth/confirm-sign-up')
    .send({ email, securityCode: security_code })
    .expect(204);

  const signIn = await request(server)
    .post('/auth/sign-in')
    .send({ email, password })
    .expect(200);

  return { ...signIn.body.user, token: signIn.body.token };
}
