'use strict';

const { createClient } = require('redis');

const VISITS_KEY = 'fortune:visits';

async function createRedisVisitCounter(url) {
  const client = createClient({ url });
  client.on('error', (err) => console.error('redis error:', err.message));
  await client.connect();

  return {
    async increment() {
      return client.incr(VISITS_KEY);
    },
    async current() {
      return Number(await client.get(VISITS_KEY)) || 0;
    },
    async close() {
      await client.close();
    },
  };
}

module.exports = { createRedisVisitCounter };
