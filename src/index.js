'use strict';

const { createServer } = require('./server');
const DEFAULT_FORTUNES = require('./default-fortunes');
const { createMemoryFortuneRepository } = require('./adapters/memory-fortunes');
const { createMemoryVisitCounter } = require('./adapters/memory-counter');

async function buildFortunes() {
  if (!process.env.DATABASE_URL) {
    console.warn('DATABASE_URL not set: using in-memory fortunes');
    return createMemoryFortuneRepository(DEFAULT_FORTUNES);
  }
  const { createPostgresFortuneRepository } = require('./adapters/postgres-fortunes');
  return createPostgresFortuneRepository(process.env.DATABASE_URL, DEFAULT_FORTUNES);
}

async function buildCounter() {
  if (!process.env.REDIS_URL) {
    console.warn('REDIS_URL not set: using in-memory visit counter');
    return createMemoryVisitCounter();
  }
  const { createRedisVisitCounter } = require('./adapters/redis-counter');
  return createRedisVisitCounter(process.env.REDIS_URL);
}

async function main() {
  const [fortunes, counter] = await Promise.all([buildFortunes(), buildCounter()]);
  const port = Number(process.env.PORT) || 8080;
  const server = createServer({ fortunes, counter });

  server.listen(port, '0.0.0.0', () => {
    console.log(`Listening on port ${port}`);
  });

  process.on('SIGTERM', () => {
    server.close(async () => {
      await Promise.allSettled([fortunes.close?.(), counter.close?.()]);
      process.exit(0);
    });
  });
}

main().catch((err) => {
  console.error('startup failed:', err.message);
  process.exit(1);
});
