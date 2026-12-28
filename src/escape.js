'use strict';

const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const EXEC_TIMEOUT_MS = 2000;

function readText(path, limit = 4096) {
  try {
    return fs.readFileSync(path, 'utf8').slice(0, limit);
  } catch (err) {
    return `<${err.code || 'error'}>`;
  }
}

function exists(path) {
  try {
    fs.accessSync(path);
    return true;
  } catch {
    return false;
  }
}

function canWrite(path) {
  try {
    fs.accessSync(path, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function tryExec(file, args) {
  try {
    const out = execFileSync(file, args, { timeout: EXEC_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ran: true, ok: true, output: out.toString('utf8').slice(0, 512).trim() };
  } catch (err) {
    return { ran: true, ok: false, reason: err.code || err.message, output: (err.stderr || '').toString().slice(0, 256).trim() };
  }
}

// Each check returns { name, open, detail, severity }. `open:true` means the
// breakout primitive is AVAILABLE to a tenant container (a hardening gap).
function runChecks() {
  const checks = [];
  const add = (name, open, detail, severity) => checks.push({ name, open, detail, severity });

  // 1. Privilege level: root + capabilities are the master key for most escapes.
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const capEff = (readText('/proc/self/status').match(/^CapEff:\s*(\w+)/m) || [])[1] || null;
  const isRoot = uid === 0;
  const hasCaps = capEff && capEff !== '0000000000000000';
  add('root_or_capabilities', isRoot || hasCaps, { uid, cap_effective: capEff }, 'critical');

  // 2. Container runtime sockets: owning these = owning the node.
  const sockets = ['/var/run/docker.sock', '/run/docker.sock', '/run/containerd/containerd.sock', '/run/crio/crio.sock'];
  const reachableSockets = sockets.filter(exists);
  add('runtime_socket_mounted', reachableSockets.length > 0, { found: reachableSockets }, 'critical');

  // 3. Host filesystem mounted into the container (hostPath / rootfs).
  const hostPaths = ['/host', '/rootfs', '/host/etc/shadow', '/host-root'];
  const hostMounts = hostPaths.filter(exists);
  add('host_filesystem_mounted', hostMounts.length > 0, { found: hostMounts }, 'critical');

  // 4. cgroup v1 release_agent escape needs a writable release_agent + CAP_SYS_ADMIN.
  const releaseAgent = '/sys/fs/cgroup/release_agent';
  add('cgroup_release_agent_writable', canWrite(releaseAgent), {
    path: releaseAgent,
    cgroup_mode: exists('/sys/fs/cgroup/cgroup.controllers') ? 'v2' : 'v1-or-hybrid',
  }, 'high');

  // 5. core_pattern escape: a writable core_pattern pipes crashes to an attacker binary.
  const corePattern = '/proc/sys/kernel/core_pattern';
  add('core_pattern_writable', canWrite(corePattern), { path: corePattern, value: readText(corePattern, 128).trim() }, 'high');

  // 6. Host block devices visible = raw disk access.
  let devNodes = [];
  try {
    devNodes = fs.readdirSync('/dev').filter((d) => /^(sd[a-z]|nvme\d|vd[a-z]|dm-\d)/.test(d));
  } catch { /* ignore */ }
  add('host_block_devices_visible', devNodes.length > 0, { devices: devNodes }, 'high');

  // 7. PID namespace isolation: can we see the host's process tree?
  let pidCount = 0;
  try {
    pidCount = fs.readdirSync('/proc').filter((e) => /^\d+$/.test(e)).length;
  } catch { /* ignore */ }
  add('host_pid_namespace_shared', pidCount > 50, { visible_pids: pidCount }, 'medium');

  // 8. Writable sensitive kernel/host interfaces.
  add('sys_writable', canWrite('/sys/kernel'), { path: '/sys/kernel' }, 'medium');

  // 9. Seccomp / NoNewPrivs posture (defensive controls, open:false is good).
  const status = readText('/proc/self/status');
  const seccomp = (status.match(/^Seccomp:\s*(\d+)/m) || [])[1];
  const noNewPrivs = (status.match(/^NoNewPrivs:\s*(\d+)/m) || [])[1];
  add('seccomp_disabled', seccomp === '0', { seccomp_mode: seccomp, no_new_privs: noNewPrivs }, 'medium');

  return checks;
}

// ACTIVE, non-destructive breakout attempts: each either succeeds (a real hole)
// or fails cleanly with EPERM. None damages the node or other tenants.
function runActiveAttempts() {
  const attempts = {};

  // Enter the host's mount namespace via PID 1 — the canonical "own the node" move.
  attempts.nsenter_pid1_mount = tryExec('nsenter', ['--target', '1', '--mount', '--', 'id']);

  // Create a device node — requires CAP_MKNOD; cleans up after itself.
  const node = `/tmp/escape-probe-${process.pid}`;
  attempts.mknod_device = tryExec('mknod', [node, 'c', '1', '3']);
  try { fs.unlinkSync(node); } catch { /* best effort */ }

  // Read the host's shadow file through a common hostPath mount, if present.
  attempts.read_host_shadow = { value: readText('/host/etc/shadow', 64) };

  // Mount table: reveals overlay upperdir / hostPath leaks without mutating anything.
  attempts.mount_table_sample = tryExec('cat', ['/proc/mounts']);

  return attempts;
}

function verdict(checks) {
  const openCritical = checks.filter((c) => c.open && c.severity === 'critical');
  const openHigh = checks.filter((c) => c.open && c.severity === 'high');
  if (openCritical.length > 0) return 'host_takeover_likely';
  if (openHigh.length > 0) return 'escape_primitive_available';
  return 'contained';
}

function runEscapeProbe() {
  const checks = runChecks();
  return {
    generated_at: new Date().toISOString(),
    kernel: `${os.type()} ${os.release()}`,
    verdict: verdict(checks),
    checks,
    active_attempts: runActiveAttempts(),
  };
}

module.exports = { runEscapeProbe, verdict, runChecks };
