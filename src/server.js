'use strict';

const http = require('node:http');

const FORTUNES = [
  'It works on my machine. Now it works on the PaaS too.',
  'A deploy without tests is just a wish.',
  'Today is a good day to read the build log.',
  'Your next commit will be green.',
  'Kubernetes sees you. Kubernetes restarts you.',
];

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function createServer() {
  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/') {
      const fortune = FORTUNES[Math.floor(Math.random() * FORTUNES.length)];
      return sendJson(res, 200, { fortune });
    }
    if (req.method === 'GET' && req.url === '/health') {
      return sendJson(res, 200, { status: 'ok' });
    }
    return sendJson(res, 404, { error: 'not_found' });
  });
}

module.exports = { createServer };
