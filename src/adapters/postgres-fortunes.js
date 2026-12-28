'use strict';

const { Pool } = require('pg');

async function createPostgresFortuneRepository(connectionString, seed = []) {
  const pool = new Pool({ connectionString, max: 5 });

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fortunes (
      id SERIAL PRIMARY KEY,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const { rows } = await pool.query('SELECT count(*)::int AS n FROM fortunes');
  if (rows[0].n === 0 && seed.length > 0) {
    await pool.query('INSERT INTO fortunes (text) SELECT unnest($1::text[])', [seed]);
  }

  return {
    async random() {
      const result = await pool.query('SELECT text FROM fortunes ORDER BY random() LIMIT 1');
      if (result.rows.length === 0) throw new Error('no fortunes available');
      return result.rows[0].text;
    },
    async add(text) {
      const result = await pool.query('INSERT INTO fortunes (text) VALUES ($1) RETURNING text', [text]);
      return result.rows[0].text;
    },
    async count() {
      const result = await pool.query('SELECT count(*)::int AS n FROM fortunes');
      return result.rows[0].n;
    },
    async close() {
      await pool.end();
    },
  };
}

module.exports = { createPostgresFortuneRepository };
