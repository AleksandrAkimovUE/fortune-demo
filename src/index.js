'use strict';

const { createServer } = require('./server');

const port = Number(process.env.PORT) || 8080;
const server = createServer();

server.listen(port, '0.0.0.0', () => {
  console.log(`Listening on port ${port}`);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
