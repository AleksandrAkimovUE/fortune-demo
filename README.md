# fortune-demo

Minimal Node.js app used to exercise the Moreunix PaaS: fortunes are stored in
PostgreSQL and page visits are counted in Redis.

## Endpoints

| Method | Path        | Description                                                        |
| ------ | ----------- | ------------------------------------------------------------------ |
| GET    | `/`         | Random fortune plus the visit count: `{"fortune": "...", "visits": 1}` |
| GET    | `/stats`    | Visit and fortune totals, without counting a visit                 |
| POST   | `/fortunes` | Add a fortune: body `{"text": "..."}` (1-280 chars) → `201`, else `400` |
| GET    | `/health`   | Liveness probe, does not touch dependencies                        |

A failing dependency returns `503 {"error": "unavailable"}`.

## Configuration

| Variable       | Default       | Effect                                       |
| -------------- | ------------- | -------------------------------------------- |
| `PORT`         | `8080`        | Listening port                               |
| `DATABASE_URL` | _(unset)_     | PostgreSQL URL; unset uses in-memory fortunes |
| `REDIS_URL`    | _(unset)_     | Redis URL; unset uses an in-memory counter    |

On Moreunix, binding the app's `database` and `cache` provides `DATABASE_URL`
and `REDIS_URL`. The `fortunes` table is created and seeded on first start.

## Development

```bash
npm ci
npm run lint
npm test
npm start
```
