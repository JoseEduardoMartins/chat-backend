import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { createApp, createUser } from './helpers';

describe('Conta: código, reenvio, recuperação de senha e limites (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  const http = () => request(app.getHttpServer());

  const codeOf = async (email: string) => {
    const [row] = await db.query(
      'SELECT security_code AS code, security_code_attempts AS attempts FROM user WHERE email = ?',
      [email],
    );
    return row as { code: string | null; attempts: number };
  };

  const signUp = (email: string, phone: string) =>
    http()
      .post('/auth/sign-up')
      .send({ name: 'Nova', email, phone, password: 'senha-forte-123' })
      .expect(201);

  beforeAll(async () => {
    app = await createApp();
    db = app.get(DataSource);
  });

  afterAll(() => app.close());

  it('login sem confirmar devolve o código EMAIL_NOT_VERIFIED', async () => {
    await signUp('pendente@test.com', '48911110001');
    const res = await http()
      .post('/auth/sign-in')
      .send({ email: 'pendente@test.com', password: 'senha-forte-123' })
      .expect(401);
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('reenviar troca o código e invalida o anterior', async () => {
    await signUp('reenvio@test.com', '48911110002');
    const { code: old } = await codeOf('reenvio@test.com');

    await http()
      .post('/auth/resend-code')
      .send({ email: 'reenvio@test.com' })
      .expect(204);
    const { code: fresh } = await codeOf('reenvio@test.com');
    expect(fresh).toMatch(/^\d{6}$/);

    if (old !== fresh)
      await http()
        .post('/auth/confirm-sign-up')
        .send({ email: 'reenvio@test.com', securityCode: old })
        .expect(400);
    await http()
      .post('/auth/confirm-sign-up')
      .send({ email: 'reenvio@test.com', securityCode: fresh })
      .expect(204);
  });

  it('reenviar e esqueci a senha respondem 204 para e-mail que não existe', async () => {
    await http()
      .post('/auth/resend-code')
      .send({ email: 'ninguem@test.com' })
      .expect(204);
    await http()
      .post('/auth/forgot-password')
      .send({ email: 'ninguem@test.com' })
      .expect(204);
  });

  it('código vencido não confirma', async () => {
    await signUp('vencido@test.com', '48911110003');
    const { code } = await codeOf('vencido@test.com');
    await db.query(
      'UPDATE user SET security_code_expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE email = ?',
      ['vencido@test.com'],
    );

    const res = await http()
      .post('/auth/confirm-sign-up')
      .send({ email: 'vencido@test.com', securityCode: code })
      .expect(400);
    expect(res.body.message).toEqual(['Código expirado. Peça um novo código.']);
  });

  it('5 erros seguidos descartam o código, mesmo que depois venha o certo', async () => {
    await signUp('chute@test.com', '48911110004');
    const { code } = await codeOf('chute@test.com');
    const wrong = code === '111111' ? '222222' : '111111';

    for (let i = 1; i <= 4; i++) {
      const res = await http()
        .post('/auth/confirm-sign-up')
        .send({ email: 'chute@test.com', securityCode: wrong })
        .expect(400);
      expect(res.body.message).toEqual(['Código inválido']);
    }
    const last = await http()
      .post('/auth/confirm-sign-up')
      .send({ email: 'chute@test.com', securityCode: wrong })
      .expect(400);
    expect(last.body.message).toEqual([
      'Muitas tentativas erradas. Peça um novo código.',
    ]);

    await http()
      .post('/auth/confirm-sign-up')
      .send({ email: 'chute@test.com', securityCode: code })
      .expect(400);
    expect((await codeOf('chute@test.com')).code).toBeNull();
  });

  it('redefine a senha com o código e o código não serve duas vezes', async () => {
    const user = await createUser(app, 'Esquecida');
    await http()
      .post('/auth/forgot-password')
      .send({ email: user.email })
      .expect(204);
    const { code } = await codeOf(user.email);

    await http()
      .post('/auth/reset-password')
      .send({
        email: user.email,
        securityCode: code,
        password: 'nova-senha-456',
      })
      .expect(204);

    await http()
      .post('/auth/sign-in')
      .send({ email: user.email, password: 'senha-forte-123' })
      .expect(401);
    await http()
      .post('/auth/sign-in')
      .send({ email: user.email, password: 'nova-senha-456' })
      .expect(200);

    await http()
      .post('/auth/reset-password')
      .send({
        email: user.email,
        securityCode: code,
        password: 'outra-senha-789',
      })
      .expect(400);
  });

  it('não redefine senha de conta não confirmada nem de e-mail inexistente', async () => {
    await signUp('naoconfirmada@test.com', '48911110005');
    const { code } = await codeOf('naoconfirmada@test.com');
    for (const email of ['naoconfirmada@test.com', 'ninguem@test.com'])
      await http()
        .post('/auth/reset-password')
        .send({ email, securityCode: code, password: 'nova-senha-456' })
        .expect(400);
  });

  it('limita tentativas de login por IP (429)', async () => {
    process.env.THROTTLE_DISABLED = 'false';
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const res = await http()
          .post('/auth/sign-in')
          .send({ email: 'alvo@test.com', password: 'chute-123' });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses[10]).toBe(429);
    } finally {
      process.env.THROTTLE_DISABLED = 'true';
    }
  });

  it('health responde com o banco no ar e headers de segurança', async () => {
    const res = await http().get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: 'up' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
