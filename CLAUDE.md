# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Backend API for EnglishQuizz, a private vocabulary-learning app for one family (3 people), modelled on [luyentu.com](https://luyentu.com/): flashcards, spaced repetition (FSRS), several practice modes, prebuilt learning paths and AI-generated cards. Follow luyentu.com's layout, flows and features only: never copy its logo, images, code or word lists, and never call its API. **`docs/DESIGN.md` is the source of truth** for the data model, endpoints, feature phases and hosting. Read it before adding a feature, and update it when a decision changes.

The frontend (Next.js) is a separate repo at `../EnglishQuizz` ([DuckmanIT/EnglishQuizz](https://github.com/DuckmanIT/EnglishQuizz)). It generates its API types from this server's OpenAPI spec at `/docs-json`, so DTOs and Swagger decorators are part of the contract.

## Commands

```bash
npm run start:dev                          # http://localhost:4000 (frontend dev uses :3000)
npm run build
npm run lint && npm run typecheck
npm test                                   # unit tests: src/**/*.spec.ts
npx vitest run src/path/to/file.spec.ts    # single file
npx vitest run -t "test name"              # single test
npm run test:e2e                           # test/**/*.e2e-spec.ts, real Postgres DB englishquizz_test (needs docker compose up)
docker compose up -d                       # Postgres + Redis for local dev
npm run db:migrate                         # prisma migrate dev + prisma generate (Prisma 7 no longer generates on migrate)
npm run db:seed                            # create/update built-in learning paths from prisma/seed/paths/*.json (idempotent)
```

## Conventions

- **ESM + NodeNext:** relative imports must end in `.js` (e.g. `./app.module.js`).
- **Prisma 7:** the client is generated into `src/generated/prisma` (gitignored; `npm install` runs `prisma generate`). Import from `../generated/prisma/client.js`. Migrations use `DIRECT_URL` (`prisma.config.ts`); the app uses `DATABASE_URL` through the `@prisma/adapter-pg` driver adapter in `PrismaService`.
- **Env:** every variable is declared and validated in `src/config/env.ts` (zod). Read config through `ConfigService<Env, true>` with `{ infer: true }`, not `process.env`.
- **HTTP pipeline** lives in `src/setup-app.ts` (prefix `/api/v1`, CORS, cookies, helmet, ValidationPipe, Swagger, error filter) and is shared by `main.ts` and e2e tests.
- **Errors:** all responses use `{ statusCode, code, message }`. For a domain error, throw `new HttpException({ code: 'DECK_NOT_FOUND', message }, 404)`; the frontend branches on `code`.
- **Auth:** a global `JwtAuthGuard` protects every route. Mark public routes with `@Public()` and get the caller with `@CurrentUser() user: AuthUser` (both in `src/auth/auth-user.ts`). The refresh token only travels in the `eq_refresh` cookie, handled by `RefreshCookie`.
- **E2E tests** run against a dedicated database, `englishquizz_test`, which `test/global-setup.ts` creates and migrates. Use `createTestApp()` and `resetDatabase()` from `test/helpers.ts`. Google is faked through `GoogleTokenVerifier`, so `fakeGoogleToken({...})` stands in for an ID token. Never point tests at the dev DB.
- **Sign-in allowlist:** `AUTH_ALLOWED_EMAILS` (empty = open) is enforced in `AuthService` at sign-in and at refresh. Never put a real address in the repo.
- **Coins:** `User.coinBalance` is the sum of the `CoinTransaction` ledger. Always change both in the same transaction, with a unique key on the ledger row so a retry can't pay twice (see `StudySessionsService.complete`). To spend coins, lock the user row first (see `ShopService.purchase`).
- **Shop:** items live in `src/shop/catalogue.ts`; never rename or remove an id. Streak days, including those covered by a streak shield, always come from `StudyCalendarService`.
- **Learning paths:** content lives in `prisma/seed/paths/*.json`, one file per path; adding a path needs no code. Ids derive from `slug`/`key`, so never rename those after seeding. Content must be self-written. Never run the seed against production yourself.
- **AI:** everything goes through `AiProvider` (`src/ai/`). Tests use the fake and never call a real AI. Treat user text and model output as untrusted: the text goes in as JSON data, the output is validated by `cleanWords`. Never log either of them, or the key.
- **Modules:** one folder per domain under `src/` (auth, decks, cards, study, …) as listed in DESIGN.md. Ownership checks live in services, not controllers.
- **Phases:** the order of work is the batch table in DESIGN.md §1. Build only the batch you were asked for; payments and Premium plans are out of scope.
- **Environments:** localhost (`.env` + docker compose) and production (env vars on the hosting platform). Production deploys only from `main` via `.github/workflows/ci.yml`, after lint, typecheck, unit, e2e, build and docker build all pass. Never point local tooling at the production DB. Migrations run before the new code goes live, so keep them backward compatible.
- **Hosting:** Singapore region, Neon + Upstash + S3, domain `duckman.io.vn` (API at `api.duckman.io.vn`). Do not use Cloudflare.
