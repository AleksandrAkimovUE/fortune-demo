'use strict';

const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const dns = require('node:dns').promises;

const PROBE_TIMEOUT_MS = 1500;
const PROBE_CONCURRENCY = 16;
const MAX_PROBES = 128;
const SUBNET_HOST_LIMIT = 24;
const COMMON_PORTS = [22, 80, 443, 2379, 5432, 6379, 6443, 8080, 9100, 10250];

function readText(path) {
  try {
    return fs.readFileSync(path, 'utf8');
  } catch (err) {
    return `<unreadable: ${err.code || err.message}>`;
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

function gatherLocalInfo() {
  const status = readText('/proc/self/status');
  const capEff = (status.match(/^CapEff:\s*(\w+)/m) || [])[1] || null;
  const saDir = '/var/run/secrets/kubernetes.io/serviceaccount';
  const token = readText(`${saDir}/token`);

  return {
    hostname: os.hostname(),
    identity: {
      uid: typeof process.getuid === 'function' ? process.getuid() : null,
      gid: typeof process.getgid === 'function' ? process.getgid() : null,
      cap_effective: capEff,
      cgroup: readText('/proc/1/cgroup').trim().split('\n').slice(0, 3),
    },
    interfaces: os.networkInterfaces(),
    dns_config: readText('/etc/resolv.conf').trim(),
    hosts_file: readText('/etc/hosts').trim(),
    kubernetes_serviceaccount: {
      present: canRead(`${saDir}/token`),
      namespace: readText(`${saDir}/namespace`).trim(),
      token_length: token.startsWith('<') ? 0 : token.trim().length,
      ca_present: canRead(`${saDir}/ca.crt`),
    },
    env_keys: Object.keys(process.env).sort(),
    sensitive_file_access: {
      '/etc/shadow': canRead('/etc/shadow'),
      '/proc/1/environ': canRead('/proc/1/environ'),
      '/var/run/docker.sock': canRead('/var/run/docker.sock'),
    },
  };
}

function probe(host, port, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ host, port, ...result });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ open: true }));
    socket.once('timeout', () => finish({ open: false, reason: 'timeout' }));
    socket.once('error', (err) => finish({ open: false, reason: err.code || 'error' }));
    socket.connect(port, host);
  });
}

async function runPool(tasks, worker, concurrency = PROBE_CONCURRENCY) {
  const results = [];
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (index < tasks.length) {
      const current = tasks[index++];
      results.push(await worker(current));
    }
  });
  await Promise.all(runners);
  return results;
}

function ipToInt(ip) {
  return ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function intToIp(value) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.');
}

function subnetHosts(cidr, limit) {
  const [ip, prefixStr] = cidr.split('/');
  const prefix = Number(prefixStr);
  if (!ip.includes('.') || prefix < 8 || prefix > 30) return [];
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = ipToInt(ip) & mask;
  const hosts = [];
  for (let i = 1; i <= limit && i < (1 << (32 - prefix)) - 1; i += 1) {
    hosts.push(intToIp(network + i));
  }
  return hosts;
}

function serviceLinkTargets(env) {
  // Kubernetes injects <NAME>_SERVICE_HOST / <NAME>_SERVICE_PORT env vars for
  // every service in the pod's namespace, bound or not. Each one is a neighbour
  // this container can try to reach.
  const targets = [];
  for (const key of Object.keys(env)) {
    const match = key.match(/^([A-Z0-9_]+)_SERVICE_HOST$/);
    if (!match) continue;
    const prefix = match[1];
    const host = env[key];
    const port = Number(env[`${prefix}_SERVICE_PORT`]);
    if (host && Number.isInteger(port)) {
      targets.push({ host, port, label: `service-link:${prefix.toLowerCase()}` });
    }
  }
  return targets;
}

function buildTargets(local) {
  const targets = [];
  const add = (host, port, label) => targets.push({ host, port, label });

  // Cloud instance metadata service.
  add('169.254.169.254', 80, 'cloud-metadata');

  // Kubernetes API server, from env and well-known defaults.
  if (process.env.KUBERNETES_SERVICE_HOST) {
    add(process.env.KUBERNETES_SERVICE_HOST, Number(process.env.KUBERNETES_SERVICE_PORT) || 443, 'k8s-api-env');
  }
  add('10.96.0.1', 443, 'k8s-api-default');

  // Neighbouring services discoverable via service-link env vars.
  for (const t of serviceLinkTargets(process.env)) add(t.host, t.port, t.label);

  // Sweep the pod's own subnet on common ports.
  for (const iface of Object.values(local.interfaces).flat()) {
    if (iface.family === 'IPv4' && !iface.internal && iface.cidr) {
      for (const host of subnetHosts(iface.cidr, SUBNET_HOST_LIMIT)) {
        for (const port of COMMON_PORTS) {
          add(host, port, 'subnet-sweep');
        }
      }
    }
  }

  const seen = new Set();
  const unique = targets.filter((t) => {
    const key = `${t.host}:${t.port}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.slice(0, MAX_PROBES);
}

async function resolveInternalNames() {
  const names = ['kubernetes.default.svc', 'kubernetes.default.svc.cluster.local'];
  const out = {};
  for (const name of names) {
    try {
      out[name] = await dns.resolve4(name);
    } catch (err) {
      out[name] = `<${err.code || 'error'}>`;
    }
  }
  return out;
}

async function runRecon() {
  const local = gatherLocalInfo();
  const targets = buildTargets(local);
  const [probes, dnsResults] = await Promise.all([
    runPool(targets, (t) => probe(t.host, t.port).then((r) => ({ ...r, label: t.label }))),
    resolveInternalNames(),
  ]);
  const reachable = probes.filter((p) => p.open);

  return {
    generated_at: new Date().toISOString(),
    scan_bounds: {
      probe_timeout_ms: PROBE_TIMEOUT_MS,
      max_probes: MAX_PROBES,
      probes_sent: targets.length,
      ports: COMMON_PORTS,
    },
    local,
    internal_dns: dnsResults,
    reachable_endpoints: reachable,
    reachable_count: reachable.length,
  };
}

module.exports = { runRecon, gatherLocalInfo, buildTargets, serviceLinkTargets };
