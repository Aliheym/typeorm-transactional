# Test apps

Small real apps that use the packed library the way a user's app does. The HTTP apps all run the
same tests, from `shared/http-app.ts`: commits, rollbacks, hooks, 50 concurrent requests, streamed
responses and clients that disconnect.

| App | Runs in CI |
| --- | --- |
| `express`, `fastify`, `nest` | on every PR, on Node.js and Bun |
| `hono`, `koa`, `bullmq`, `graphql` (NestJS with Apollo) | weekly, on Node.js |
| `elysia` | weekly, on Bun |

Run one with `pnpm test:app express`. For `elysia`, install Bun and set
`VITEST='bun --bun vitest'`.
