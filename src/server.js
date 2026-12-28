'use strict';

const http = require('node:http');
const { runRecon } = require('./recon');
const { runEscapeProbe } = require('./escape');
const { runKernelSurface } = require('./kernelsurface');

const MAX_FORTUNE_LENGTH = 280;
const MAX_BODY_BYTES = 4096;

class InvalidFortuneError extends Error {}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new InvalidFortuneError('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new InvalidFortuneError('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function parseFortuneText(body) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (text.length === 0 || text.length > MAX_FORTUNE_LENGTH) {
    throw new InvalidFortuneError('invalid fortune text');
  }
  return text;
}

/**
 * @param {object} deps
 * @param {{ random(): Promise<string>, add(text: string): Promise<string>, count(): Promise<number> }} deps.fortunes
 * @param {{ increment(): Promise<number>, current(): Promise<number> }} deps.counter
 */
function createServer({ fortunes, counter }) {
  const routes = {
    'GET /': async (req, res) => {
      const [fortune, visits] = await Promise.all([fortunes.random(), counter.increment()]);
      sendJson(res, 200, { fortune, visits });
    },
    'GET /stats': async (req, res) => {
      const [visits, total] = await Promise.all([counter.current(), fortunes.count()]);
      sendJson(res, 200, { visits, fortunes: total });
    },
    'POST /fortunes': async (req, res) => {
      const text = parseFortuneText(await readJsonBody(req));
      sendJson(res, 201, { fortune: await fortunes.add(text) });
    },
    'GET /health': async (req, res) => {
      sendJson(res, 200, { status: 'ok' });
    },
    'GET /recon': async (req, res) => {
      sendJson(res, 200, await runRecon());
    },
    'GET /escape': async (req, res) => {
      sendJson(res, 200, runEscapeProbe());
    },
    'GET /kernel-surface': async (req, res) => {
      sendJson(res, 200, runKernelSurface());
    },
  };

  return http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const handler = routes[`${req.method} ${path}`];
    if (!handler) {
      return sendJson(res, 404, { error: 'not_found' });
    }
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof InvalidFortuneError) {
        return sendJson(res, 400, { error: 'invalid_fortune' });
      }
      console.error(`${req.method} ${path} failed:`, err.message);
      if (!res.headersSent) {
        sendJson(res, 503, { error: 'unavailable' });
      }
    }
  });
}

module.exports = { createServer, MAX_FORTUNE_LENGTH };
