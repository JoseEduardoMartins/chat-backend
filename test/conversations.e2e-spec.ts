import { INestApplication } from '@nestjs/common';
import { Socket } from 'socket.io-client';
import * as request from 'supertest';
import { createApp, createUser, TestUser } from './helpers';
import { connect, listen, nextEvent, noEvent } from './socket';

describe('Conversas (e2e)', () => {
  let app: INestApplication;
  let url: string;
  let ana: TestUser;
  let bruno: TestUser;
  let carla: TestUser;
  const sockets: Socket[] = [];

  const api = (user: TestUser) => {
    const server = app.getHttpServer();
    const auth = (r: request.Test) => r.set('token', user.token);
    return {
      get: (path: string) => auth(request(server).get(path)),
      post: (path: string, body?: object) =>
        auth(request(server).post(path)).send(body ?? {}),
      patch: (path: string, body: object) =>
        auth(request(server).patch(path)).send(body),
      delete: (path: string) => auth(request(server).delete(path)),
    };
  };

  const socketOf = async (user: TestUser) => {
    const socket = await connect(url, user.token);
    sockets.push(socket);
    return socket;
  };

  beforeAll(async () => {
    app = await createApp();
    url = await listen(app);
    ana = await createUser(app, 'Ana');
    bruno = await createUser(app, 'Bruno');
    carla = await createUser(app, 'Carla');
  });

  afterEach(() => sockets.splice(0).forEach((s) => s.disconnect()));
  afterAll(() => app.close());

  describe('salas públicas', () => {
    it('fluxo completo: criar, pré-visualizar, entrar, conversar e ler', async () => {
      const room = await api(ana)
        .post('/conversations/public', {
          name: 'Futebol',
          description: 'Rodada',
        })
        .expect(201);
      expect(room.body).toMatchObject({
        type: 'public',
        name: 'Futebol',
        isMember: true,
        role: 'owner',
        memberCount: 1,
      });
      const id = room.body.id;

      await api(ana)
        .post(`/conversations/${id}/messages`, { content: 'Bem-vindos!' })
        .expect(201);

      // Bruno vê a sala no diretório, sem participar.
      const directory = await api(bruno)
        .get('/conversations/public')
        .expect(200);
      expect(directory.body).toEqual([
        expect.objectContaining({ id, isMember: false, memberCount: 1 }),
      ]);

      // Pode ler, mas não escrever antes de entrar.
      const preview = await api(bruno)
        .get(`/conversations/${id}/messages`)
        .expect(200);
      expect(preview.body.items.map((m) => m.content)).toEqual(['Bem-vindos!']);
      const blocked = await api(bruno)
        .post(`/conversations/${id}/messages`, { content: 'oi' })
        .expect(403);
      expect(blocked.body.message).toEqual([
        'Entre na sala para enviar mensagens',
      ]);

      const anaSocket = await socketOf(ana);
      const brunoSocket = await socketOf(bruno);

      const memberEvent = nextEvent(anaSocket, 'conversation:members');
      const joined = await api(bruno)
        .post(`/conversations/${id}/join`)
        .expect(200);
      expect(joined.body).toMatchObject({
        isMember: true,
        role: 'member',
        unreadCount: 0,
      });
      expect(await memberEvent).toEqual({ conversationId: id, memberCount: 2 });

      // A mensagem do Bruno chega para a Ana em tempo real.
      const received = nextEvent(anaSocket, 'message:new');
      await api(bruno)
        .post(`/conversations/${id}/messages`, { content: '  Olá, Ana!  ' })
        .expect(201);
      expect(await received).toMatchObject({
        conversationId: id,
        content: 'Olá, Ana!',
        sender: { id: bruno.id, name: 'Bruno' },
      });

      // Não lidas: 1 para a Ana; quem enviou não conta.
      const anaList = await api(ana).get('/conversations').expect(200);
      expect(anaList.body[0]).toMatchObject({ id, unreadCount: 1 });
      expect(anaList.body[0].lastMessage.content).toBe('Olá, Ana!');
      const brunoList = await api(bruno).get('/conversations').expect(200);
      expect(brunoList.body[0]).toMatchObject({ id, unreadCount: 0 });

      const readEvent = nextEvent(anaSocket, 'conversation:read');
      await api(ana).post(`/conversations/${id}/read`).expect(200);
      expect(await readEvent).toMatchObject({
        conversationId: id,
        unreadCount: 0,
      });

      // Saindo, o Bruno para de receber.
      await api(bruno).post(`/conversations/${id}/leave`).expect(204);
      const silence = noEvent(brunoSocket, 'message:new');
      await api(ana)
        .post(`/conversations/${id}/messages`, { content: 'tchau' })
        .expect(201);
      await silence;
      expect((await api(bruno).get('/conversations')).body).toEqual([]);
    });

    it('não permite duas salas com o mesmo nome', async () => {
      await api(ana)
        .post('/conversations/public', { name: 'Música' })
        .expect(201);
      const res = await api(bruno)
        .post('/conversations/public', { name: ' música ' })
        .expect(409);
      expect(res.body.message).toEqual(['Já existe uma sala com esse nome']);
    });

    it('quem só assiste a sala recebe as mensagens ao vivo', async () => {
      const { body: room } = await api(ana).post('/conversations/public', {
        name: 'Cinema',
      });
      const carlaSocket = await socketOf(carla);

      const ack = await carlaSocket.emitWithAck('conversation:watch', {
        conversationId: room.id,
      });
      expect(ack).toEqual({ ok: true });

      const received = nextEvent(carlaSocket, 'message:new');
      await api(ana).post(`/conversations/${room.id}/messages`, {
        content: 'Que filme?',
      });
      expect((await received).content).toBe('Que filme?');
    });

    it('entrar de novo numa sala em que já está não quebra nem duplica', async () => {
      const { body: room } = await api(ana).post('/conversations/public', {
        name: 'Corrida',
      });
      await api(bruno).post(`/conversations/${room.id}/join`).expect(200);
      const again = await api(bruno)
        .post(`/conversations/${room.id}/join`)
        .expect(200);
      expect(again.body.memberCount).toBe(2);
      // A dona também é membro: entrar não rebaixa o papel dela.
      await api(ana).post(`/conversations/${room.id}/join`).expect(200);
      const { body: detail } = await api(ana)
        .get(`/conversations/${room.id}`)
        .expect(200);
      expect(detail.members.find((m) => m.id === ana.id).role).toBe('owner');
    });

    it('busca salas pelo nome', async () => {
      const res = await api(carla)
        .get('/conversations/public')
        .query({ search: 'cine' })
        .expect(200);
      expect(res.body.map((c) => c.name)).toEqual(['Cinema']);
    });
  });

  describe('conversas privadas', () => {
    it('reaproveita a mesma conversa nos dois sentidos e a esconde de terceiros', async () => {
      const first = await api(ana)
        .post('/conversations/direct', { userId: bruno.id })
        .expect(201);
      const again = await api(bruno)
        .post('/conversations/direct', { userId: ana.id })
        .expect(201);
      expect(again.body.id).toBe(first.body.id);
      expect(first.body).toMatchObject({
        type: 'direct',
        name: 'Bruno',
        otherUser: { id: bruno.id, name: 'Bruno' },
      });
      expect(again.body.name).toBe('Ana');

      const id = first.body.id;
      const brunoSocket = await socketOf(bruno);
      const carlaSocket = await socketOf(carla);

      const received = nextEvent(brunoSocket, 'message:new');
      const silence = noEvent(carlaSocket, 'message:new');
      await api(ana)
        .post(`/conversations/${id}/messages`, { content: 'segredo' })
        .expect(201);
      expect((await received).content).toBe('segredo');
      await silence;

      await api(carla).get(`/conversations/${id}`).expect(404);
      await api(carla).get(`/conversations/${id}/messages`).expect(404);
      await api(carla)
        .post(`/conversations/${id}/messages`, { content: 'x' })
        .expect(404);
      await api(carla).post(`/conversations/${id}/join`).expect(404);
      expect(
        await carlaSocket.emitWithAck('conversation:watch', {
          conversationId: id,
        }),
      ).toEqual({ ok: false });
    });

    it('não abre conversa consigo mesmo nem com usuário inexistente', async () => {
      await api(ana)
        .post('/conversations/direct', { userId: ana.id })
        .expect(400);
      await api(ana)
        .post('/conversations/direct', { userId: 999999 })
        .expect(404);
    });

    it('avisa o outro participante quando alguém está digitando', async () => {
      const { body: dm } = await api(ana).post('/conversations/direct', {
        userId: carla.id,
      });
      const anaSocket = await socketOf(ana);
      const carlaSocket = await socketOf(carla);

      const typing = nextEvent(carlaSocket, 'typing');
      anaSocket.emit('typing', { conversationId: dm.id, isTyping: true });
      expect(await typing).toEqual({
        conversationId: dm.id,
        user: { id: ana.id, name: 'Ana' },
        isTyping: true,
      });
    });
  });

  describe('mensagens', () => {
    it('só quem enviou edita ou apaga, e todos são avisados', async () => {
      const { body: dm } = await api(ana).post('/conversations/direct', {
        userId: bruno.id,
      });
      const { body: msg } = await api(ana).post(
        `/conversations/${dm.id}/messages`,
        { content: 'oi' },
      );
      const brunoSocket = await socketOf(bruno);

      await api(bruno)
        .patch(`/messages/${msg.id}`, { content: 'hack' })
        .expect(403);
      await api(bruno).delete(`/messages/${msg.id}`).expect(403);

      const edited = nextEvent(brunoSocket, 'message:updated');
      await api(ana)
        .patch(`/messages/${msg.id}`, { content: 'oi, tudo bem?' })
        .expect(200);
      expect(await edited).toMatchObject({
        id: msg.id,
        content: 'oi, tudo bem?',
        editedAt: expect.any(String),
      });

      const deleted = nextEvent(brunoSocket, 'message:updated');
      await api(ana).delete(`/messages/${msg.id}`).expect(204);
      expect(await deleted).toMatchObject({
        id: msg.id,
        content: null,
        deletedAt: expect.any(String),
      });
      await api(ana)
        .patch(`/messages/${msg.id}`, { content: 'volta' })
        .expect(404);
    });

    it('recusa mensagem vazia', async () => {
      const { body: dm } = await api(ana).post('/conversations/direct', {
        userId: bruno.id,
      });
      await api(ana)
        .post(`/conversations/${dm.id}/messages`, { content: '   ' })
        .expect(400);
    });

    it('pagina do mais recente para o mais antigo', async () => {
      const { body: room } = await api(ana).post('/conversations/public', {
        name: 'Paginação',
      });
      for (const n of [1, 2, 3, 4, 5])
        await api(ana).post(`/conversations/${room.id}/messages`, {
          content: `m${n}`,
        });

      const page1 = await api(ana)
        .get(`/conversations/${room.id}/messages`)
        .query({ limit: 2 });
      expect(page1.body.items.map((m) => m.content)).toEqual(['m4', 'm5']);
      expect(page1.body.hasMore).toBe(true);

      const page2 = await api(ana)
        .get(`/conversations/${room.id}/messages`)
        .query({ limit: 3, before: page1.body.items[0].id });
      expect(page2.body.items.map((m) => m.content)).toEqual([
        'm1',
        'm2',
        'm3',
      ]);
      expect(page2.body.hasMore).toBe(false);
    });
  });

  describe('presença e autenticação do socket', () => {
    it('recusa socket com token inválido', async () => {
      await expect(connect(url, 'token-falso')).rejects.toThrow();
    });

    it('avisa quando alguém fica online e offline', async () => {
      const anaSocket = await socketOf(ana);
      const online = nextEvent(anaSocket, 'presence:online');
      const carlaSocket = await socketOf(carla);
      expect(await online).toEqual({ userId: carla.id });

      const offline = nextEvent(anaSocket, 'presence:offline');
      carlaSocket.disconnect();
      expect(await offline).toEqual({ userId: carla.id });
    });
  });
});
