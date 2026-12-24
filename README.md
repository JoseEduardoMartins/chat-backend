# chat-backend

API do Chat: salas públicas e conversas privadas 1:1 com mensagens em tempo real.
NestJS 10, MySQL (TypeORM), JWT e Socket.IO. O front está em `chat-frontend`.

## Como rodar

```bash
cp .env.example .env          # defina JWT_SECRET
docker compose up -d db       # MySQL em localhost:3312
npm install
npm run start:dev             # API em http://localhost:3005 · Swagger em /api
```

Sem `MAIL_HOST` configurado, o código de confirmação do cadastro aparece no log
do backend (`SMTP não configurado — código de confirmação de ...`).

## Segurança da conta

- Código de 6 números (confirmação e redefinição de senha) vale 15 minutos e é
  descartado depois de 5 erros seguidos; reenviar gera um novo.
- Limite de tentativas por IP: login 10/min, código 10 a cada 10 min,
  cadastro/reenvio/esqueci a senha 5 a cada 10 min, demais rotas 300/min.
  Atrás de proxy, defina `TRUST_PROXY=true` para o limite usar o IP real.
- "Reenviar" e "esqueci a senha" respondem igual para e-mail que não existe.
- Headers de segurança com helmet; datas gravadas em UTC.

## Testes

Testes de ponta a ponta contra um banco `chat_test` no mesmo MySQL (HTTP + socket):

```bash
docker exec chat-db mysql -uroot -proot -e "CREATE DATABASE IF NOT EXISTS chat_test"
npm test
```

## Como funciona

**Conversas** (`conversation`) têm dois tipos:

- `public` — sala com nome, listada no diretório. Qualquer usuário logado pode ler
  (pré-visualizar), mas só envia mensagem depois de entrar.
- `direct` — conversa privada entre dois usuários, única por par (`direct_key`).
  Quem não participa recebe 404.

Participantes ficam em `conversation_member` (com `last_read_message_id` para as
não lidas) e as mensagens em `message` (edição e exclusão só por quem enviou).

### REST (header `token` ou `Authorization: Bearer`)

| Método | Rota | O que faz |
| --- | --- | --- |
| POST | `/auth/sign-up`, `/auth/confirm-sign-up`, `/auth/sign-in` | cadastro, confirmação e login |
| POST | `/auth/resend-code` | reenvia o código de confirmação |
| POST | `/auth/forgot-password`, `/auth/reset-password` | código por e-mail e nova senha |
| GET | `/auth/me` | usuário logado + token renovado |
| GET | `/health` | API e banco no ar |
| GET | `/users?search=` | busca usuários para conversa privada |
| GET | `/conversations` | minhas conversas (não lidas e última mensagem) |
| GET / POST | `/conversations/public` | diretório (`?search=`) / criar sala |
| POST | `/conversations/direct` | abrir conversa privada (`{ userId }`) |
| GET | `/conversations/:id` | detalhes e participantes |
| POST | `/conversations/:id/join` · `/leave` | entrar / sair de sala pública |
| GET / POST | `/conversations/:id/messages` | listar (`?before=&limit=`) / enviar |
| POST | `/conversations/:id/read` | marcar como lida |
| PATCH / DELETE | `/messages/:id` | editar / apagar a própria mensagem |

### Socket.IO (namespace `/chat`, `auth: { token }`)

Ao conectar, o socket entra nas salas `user:<id>` e `conv:<id>` de cada conversa.

- Servidor → cliente: `message:new`, `message:updated`, `conversation:upsert`,
  `conversation:removed`, `conversation:members`, `conversation:read`, `typing`,
  `presence:list`, `presence:online`, `presence:offline`, `auth:error`.
- Cliente → servidor: `typing { conversationId, isTyping }`,
  `conversation:watch` / `conversation:unwatch { conversationId }` (acompanhar uma
  sala pública sem entrar).

O envio de mensagem é feito por REST; a entrega para os outros é pelo socket.
