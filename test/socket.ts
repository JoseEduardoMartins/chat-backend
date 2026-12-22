import { INestApplication } from '@nestjs/common';
import { io, Socket } from 'socket.io-client';

export async function listen(app: INestApplication) {
  await app.listen(0);
  const { port } = app.getHttpServer().address();
  return `http://127.0.0.1:${port}/chat`;
}

/** Conecta e espera a lista de presença (sinal de que entrou nas salas). */
export function connect(url: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(url, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
    });
    socket.once('presence:list', () => resolve(socket));
    socket.once('connect_error', reject);
    socket.once('auth:error', (e) => reject(new Error(e.message)));
  });
}

export function nextEvent<T = any>(
  socket: Socket,
  event: string,
  timeout = 3000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Evento ${event} não chegou`)),
      timeout,
    );
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/** Garante que o evento NÃO chega dentro da janela. */
export function noEvent(socket: Socket, event: string, window = 400) {
  return new Promise<void>((resolve, reject) => {
    const handler = () => reject(new Error(`Evento ${event} chegou`));
    socket.once(event, handler);
    setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, window);
  });
}
