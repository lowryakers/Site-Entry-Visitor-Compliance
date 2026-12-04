# 0001 Stack

**Decided:** TypeScript (strict) end to end. Node 22 running TypeScript directly.
Fastify with zod schemas from a shared package. Postgres 16 with Kysely and SQL
migrations. React + Vite + Tailwind. pnpm workspaces. Hosting on Railway.

**Why:** One language and one set of contracts across server and browser. Types
catch shape errors before they run, which matters most for AI-written code.
Postgres provides row-level security, constraints and triggers, which carry the
rules that matter most (tenancy, append-only evidence) into the database itself.
Railway is already in use for ReadyDoc.

**Rejected:**

- Copying ReadyDoc's stack as is. It is JavaScript on SQLite, one company per
  database, with no migrations.
- An ORM that owns the schema (Prisma, Drizzle). Policies and triggers are central
  here, and they read most clearly as SQL.
- Serverless hosting. Background jobs and long-lived connections fit a plain
  server better.
