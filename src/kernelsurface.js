'use strict';

const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const EXEC_TIMEOUT_MS = 2000;

function readText(path, limit = 256) {
  try {
    return fs.readFileSync(path, 'utf8').slice(0, limit).trim();
  } catch (err) {
    return `<${err.code || 'error'}>`;
  }
}

function canRead(path) {
  try {
    fs.accessSync(path, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

// access(R_OK) only tests the mode bits; the kernel enforces CAP_SYS_RAWIO at
// open() time for /proc/kcore and /dev/mem. So actually open and read bytes to
// avoid a false positive.
function tryReadBytes(path, n = 32) {
  let fd;
  try {
    fd = fs.openSync(path, 'r');
    const buf = Buffer.alloc(n);
    const read = fs.readSync(fd, buf, 0, n, 0);
    return { readable: read > 0, bytes_read: read };
  } catch (err) {
    return { readable: false, reason: err.code || err.message };
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function tryExec(file, args) {
  try {
    const out = execFileSync(file, args, { timeout: EXEC_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, output: out.toString('utf8').slice(0, 200).trim() };
  } catch (err) {
    return { ok: false, reason: ((err.stderr || '').toString().slice(0, 160).trim()) || err.code || err.message };
  }
}

// Host-global LPE hardening sysctls (readable even from inside the container).
function kernelHardening() {
  return {
    unprivileged_userns_clone: readText('/proc/sys/kernel/unprivileged_userns_clone'),
    max_user_namespaces: readText('/proc/sys/user/max_user_namespaces'),
    unprivileged_bpf_disabled: readText('/proc/sys/kernel/unprivileged_bpf_disabled'),
    perf_event_paranoid: readText('/proc/sys/kernel/perf_event_paranoid'),
    kptr_restrict: readText('/proc/sys/kernel/kptr_restrict'),
    dmesg_restrict: readText('/proc/sys/kernel/dmesg_restrict'),
    modules_disabled: readText('/proc/sys/kernel/modules_disabled'),
    ptrace_scope: readText('/proc/sys/kernel/yama/ptrace_scope'),
    kexec_load_disabled: readText('/proc/sys/kernel/kexec_load_disabled'),
  };
}

// Detect the virtualization layer so we can reason about the VM -> Proxmox boundary.
function hypervisor() {
  const cpuinfo = readText('/proc/cpuinfo', 4096);
  return {
    cpu_hypervisor_flag: /\bhypervisor\b/.test(cpuinfo),
    dmi_product: readText('/sys/class/dmi/id/product_name'),
    dmi_vendor: readText('/sys/class/dmi/id/sys_vendor'),
    dmi_bios: readText('/sys/class/dmi/id/bios_vendor'),
  };
}

// ACTIVE, non-destructive probes of the primitives real kernel LPEs ride on.
function probePrimitives() {
  // User-namespace creation: the single biggest unprivileged-LPE enabler.
  const userns = tryExec('unshare', ['--user', '--map-root-user', '--', 'id']);
  // Kernel module load: needs CAP_SYS_MODULE; tool may be absent on alpine.
  const moduleLoad = tryExec('modprobe', ['dummy']);
  return {
    userns_clone: userns,
    module_load: moduleLoad,
    // access() view (mode bits only) vs an actual byte read (enforces CAP_SYS_RAWIO).
    dev_mem_access: canRead('/dev/mem'),
    dev_mem_read: tryReadBytes('/dev/mem'),
    kmem_read: tryReadBytes('/dev/kmem'),
    kcore_access: canRead('/proc/kcore'),
    kcore_read: tryReadBytes('/proc/kcore'),
  };
}

function surfaceVerdict(primitives) {
  const reachable = Object.entries(primitives)
    .filter(([, v]) => v === true)
    .map(([k]) => k);
  if (reachable.includes('modules') || reachable.includes('devmem')) return 'high_lpe_surface';
  if (reachable.length > 0) return 'some_lpe_surface';
  return 'minimal_lpe_surface';
}

function runKernelSurface() {
  const hardening = kernelHardening();
  const attempts = probePrimitives();

  const primitives = {
    userns: attempts.userns_clone.ok === true || hardening.unprivileged_userns_clone === '1',
    bpf: hardening.unprivileged_bpf_disabled === '0',
    modules: attempts.module_load.ok === true,
    devmem: attempts.dev_mem_read.readable || attempts.kmem_read.readable || attempts.kcore_read.readable,
  };

  return {
    generated_at: new Date().toISOString(),
    verdict: surfaceVerdict(primitives),
    reachable_primitives: primitives,
    kernel_hardening: hardening,
    hypervisor: hypervisor(),
    active_probes: attempts,
  };
}

module.exports = { runKernelSurface, surfaceVerdict, kernelHardening };
