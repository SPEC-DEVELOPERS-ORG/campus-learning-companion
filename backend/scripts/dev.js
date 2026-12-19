import 'dotenv/config';

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'development';
}

await import('../src/server.js');
