'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gatherLocalInfo, buildTargets, serviceLinkTargets } = require('../src/recon');

test('gatherLocalInfo reports identity, interfaces and k8s serviceaccount', () => {
  const info = gatherLocalInfo();
  assert.equal(typeof info.hostname, 'string');
  assert.ok('cap_effective' in info.identity);
  assert.equal(typeof info.interfaces, 'object');
  assert.ok('present' in info.kubernetes_serviceaccount);
  assert.ok(Array.isArray(info.env_keys));
});

test('buildTargets always probes metadata and k8s api, and stays bounded', () => {
  const targets = buildTargets(gatherLocalInfo());
  assert.ok(targets.length > 0);
  assert.ok(targets.length <= 128);
  assert.ok(targets.some((t) => t.host === '169.254.169.254'));
  // The k8s API is probed at 10.96.0.1:443. When KUBERNETES_SERVICE_HOST
  // resolves to that same address the two entries dedupe into one, so assert
  // on host:port rather than a specific label.
  assert.ok(targets.some((t) => t.host === '10.96.0.1' && t.port === 443));
  const keys = targets.map((t) => `${t.host}:${t.port}`);
  assert.equal(keys.length, new Set(keys).size, 'targets must be deduplicated');
});

test('serviceLinkTargets derives host:port from k8s service-link env vars', () => {
  const env = {
    FORTUNE_DB_SERVICE_HOST: '10.96.1.20',
    FORTUNE_DB_SERVICE_PORT: '5432',
    NOT_A_SERVICE: 'x',
  };
  assert.deepEqual(serviceLinkTargets(env), [
    { host: '10.96.1.20', port: 5432, label: 'service-link:fortune_db' },
  ]);
});
