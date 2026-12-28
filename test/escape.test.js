'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verdict, runChecks } = require('../src/escape');

test('verdict escalates to host_takeover_likely on an open critical check', () => {
  const checks = [
    { name: 'root_or_capabilities', open: true, severity: 'critical' },
    { name: 'core_pattern_writable', open: false, severity: 'high' },
  ];
  assert.equal(verdict(checks), 'host_takeover_likely');
});

test('verdict reports an available primitive on an open high check', () => {
  const checks = [
    { name: 'root_or_capabilities', open: false, severity: 'critical' },
    { name: 'core_pattern_writable', open: true, severity: 'high' },
  ];
  assert.equal(verdict(checks), 'escape_primitive_available');
});

test('verdict is contained when nothing is open', () => {
  const checks = [
    { name: 'root_or_capabilities', open: false, severity: 'critical' },
    { name: 'host_pid_namespace_shared', open: false, severity: 'medium' },
  ];
  assert.equal(verdict(checks), 'contained');
});

test('runChecks returns the expected named checks with severities', () => {
  const names = runChecks().map((c) => c.name);
  for (const required of ['root_or_capabilities', 'runtime_socket_mounted', 'host_filesystem_mounted']) {
    assert.ok(names.includes(required), `missing check: ${required}`);
  }
});
