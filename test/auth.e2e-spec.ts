import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { createApp, createUser } from './helpers';

describe('Auth (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(() => app.close());

  it('guarda a senha com bcrypt e não a devolve em nenhuma resposta', async () => {
    const user = await createUser(app, 'Ana');

    const [{ password }] = await app
      .get(DataSource)
      .query('SELECT password FROM user WHERE id = ?', [user.id]);
    expect(password).toMatch(/^\$2[aby]\$/);

    const me = await request(app.getHttpServer())
      .get('/auth/me')
      .set('token', user.token)
      .expect(200);
    expect(me.body.user).toEqual({
      id: user.id,
      name: 'Ana',
      email: user.email,
    });
    expect(me.body.token).toEqual(expect.any(String));
  });

  it('recusa login antes de confirmar o e-mail', async () => {
    const server = app.getHttpServer();
    await request(server)
      .post('/auth/sign-up')
      .send({
        name: 'Bia',
        email: 'bia@test.com',
        password: 'senha-forte-123',
        phone: '48988887777',
      })
      .expect(201);

    const res = await request(server)
      .post('/auth/sign-in')
      .send({ email: 'bia@test.com', password: 'senha-forte-123' })
      .expect(401);
    expect(res.body.message).toEqual(['Confirme seu e-mail antes de entrar']);
  });

  it('recusa senha errada', async () => {
    const user = await createUser(app);
    await request(app.getHttpServer())
      .post('/auth/sign-in')
      .send({ email: user.email, password: 'errada-123' })
      .expect(401);
  });

  it('recusa token sem assinatura válida', async () => {
    const forged =
      Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url') +
      '.' +
      Buffer.from('{"sub":1,"email":"x@y.com"}').toString('base64url') +
      '.assinatura-falsa';

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('token', forged)
      .expect(401);
    await request(app.getHttpServer()).get('/users').expect(401);
  });

  it('busca usuários verificados sem expor dados sensíveis nem o próprio usuário', async () => {
    const carla = await createUser(app, 'Carla Souza');
    const me = await createUser(app, 'Daniel');

    const res = await request(app.getHttpServer())
      .get('/users')
      .query({ search: 'carla' })
      .set('Authorization', `Bearer ${me.token}`)
      .expect(200);

    expect(res.body).toEqual([
      { id: carla.id, name: 'Carla Souza', email: carla.email },
    ]);

    const all = await request(app.getHttpServer())
      .get('/users')
      .set('token', me.token)
      .expect(200);
    expect(all.body.map((u: { id: number }) => u.id)).not.toContain(me.id);
    expect(all.body.map((u: { name: string }) => u.name)).not.toContain('Bia');
  });
});
