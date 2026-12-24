// Banco separado para os testes; o .env não sobrescreve variáveis já definidas.
process.env.DB_DATABASE = process.env.DB_TEST_DATABASE || 'chat_test';
process.env.MAIL_HOST = '';
process.env.JWT_SECRET = 'e2e-secret';
// Os testes criam muitos usuários do mesmo IP; o teste de limite liga de volta.
process.env.THROTTLE_DISABLED = 'true';
