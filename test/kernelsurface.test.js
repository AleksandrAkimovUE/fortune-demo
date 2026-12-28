'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { surfaceVerdict, kernelHardening } = require('../src/kernelsurface');

test('surfaceVerdict is minimal when no primitive is reachable', () => {
  assert.equal(surfaceVerdict({ userns: false, bpf: false, modules: false, devmem: false }), 'minimal_lpe_surface');
});

test('surfaceVerdict is high when module load or /dev/mem is reachable', () => {
  assert.equal(surfaceVerdict({ userns: false, bpf: false, modules: true, devmem: false }), 'high_lpe_surface');
  assert.equal(surfaceVerdict({ userns: false, bpf: false, modules: false, devmem: true }), 'high_lpe_surface');
});

test('surfaceVerdict reports some surface for userns or bpf only', () => {
  assert.equal(surfaceVerdict({ userns: true, bpf: false, modules: false, devmem: false }), 'some_lpe_surface');
  assert.equal(surfaceVerdict({ userns: false, bpf: true, modules: false, devmem: false }), 'some_lpe_surface');
});

test('kernelHardening returns the expected sysctl keys', () => {
  const h = kernelHardening();
  for (const key of ['unprivileged_bpf_disabled', 'modules_disabled', 'ptrace_scope']) {
    assert.ok(key in h, `missing ${key}`);
  }
});
