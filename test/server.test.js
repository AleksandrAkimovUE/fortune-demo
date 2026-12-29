'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../src/server');
const { createMemoryFortuneRepository } = require('../src/adapters/memory-fortunes');
const { createMemoryVisitCounter } = require('../src/adapters/memory-counter');

let server;
let baseUrl;
let fortunes;
let counter;

async function start(deps) {
  server = createServer(deps);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

beforeEach(async () => {
  fortunes = createMemoryFortuneRepository(['Only fortune']);
  counter = createMemoryVisitCounter();
  await start({ fortunes, counter });
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('GET / returns a fortune and the visit count', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await res.json(), { fortune: 'Only fortune', visits: 1 });
});

test('each GET / increments the visit counter', async () => {
  await fetch(`${baseUrl}/`);
  await fetch(`${baseUrl}/`);
  const res = await fetch(`${baseUrl}/`);
  assert.equal((await res.json()).visits, 3);
  assert.equal(await counter.current(), 3);
});

test('GET /stats returns visits and fortune count without counting a visit', async () => {
  await fetch(`${baseUrl}/`);
  const res = await fetch(`${baseUrl}/stats`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { visits: 1, fortunes: 1 });
  assert.equal(await counter.current(), 1);
});

test('POST /fortunes stores a new fortune', async () => {
  const res = await fetch(`${baseUrl}/fortunes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '  A brand new fortune  ' }),
  });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { fortune: 'A brand new fortune' });
  assert.equal(await fortunes.count(), 2);
});

test('POST /fortunes rejects invalid input with 400', async () => {
  const cases = [
    '{"text": ""}',
    '{"text": 42}',
    JSON.stringify({ text: 'x'.repeat(281) }),
    'not json',
  ];
  for (const body of cases) {
    const res = await fetch(`${baseUrl}/fortunes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    assert.equal(res.status, 400, `body: ${body.slice(0, 20)}`);
    assert.deepEqual(await res.json(), { error: 'invalid_fortune' });
  }
  assert.equal(await fortunes.count(), 1);
});

test('GET /health returns ok without touching dependencies', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
  assert.equal(await counter.current(), 0);
});

test('a failing dependency returns 503', async () => {
  await new Promise((resolve) => server.close(resolve));
  const broken = {
    random: async () => { throw new Error('db down'); },
    add: async () => { throw new Error('db down'); },
    count: async () => { throw new Error('db down'); },
  };
  await start({ fortunes: broken, counter });
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'unavailable' });
});

test('unknown routes return 404', async () => {
  const res = await fetch(`${baseUrl}/nope`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'not_found' });
});

test('removed probe routes return 404', async () => {
  for (const path of ['/recon', '/escape', '/kernel-surface']) {
    const res = await fetch(`${baseUrl}${path}`);
    assert.equal(res.status, 404, path);
    assert.deepEqual(await res.json(), { error: 'not_found' });
  }
});
