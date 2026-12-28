'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gatherLocalInfo, buildTargets } = require('../src/recon');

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
  assert.ok(targets.some((t) => t.label === 'k8s-api-default'));
});
