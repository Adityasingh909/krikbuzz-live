# Krikbuzz Live — Database Documentation

**Engine:** PostgreSQL 18.4  
**Database / Schema:** `krikbuzz_live` / `public`  
**ORM:** Prisma `7.10.1` via `pg.Pool` + `@prisma/adapter-pg`  
**Schema:** [`server/prisma/schema.prisma`](../server/prisma/schema.prisma)  
**Initial Migration:** [`20261222170111_init_core_schema`](../server/prisma/migrations/20261222170111_init_core_schema/migration.sql)  
**Seed Script:** [`server/prisma/seed.js`](../server/prisma/seed.js)

---

## 1. Database Architecture

Krikbuzz Live separates **authoritative live scoreboard state** (`MatchState`), **append-only delivery event history** (`Ball`), **match structure** (`Match`, `Innings`), **identity/authentication** (`User`), and **fan engagement / AI outputs** (`Prediction`, `ChatMessage`, `AICommentary`) inside PostgreSQL:

- **Connection Layer (`server/src/config/prisma.js`):** A lazy singleton creates a `pg.Pool` from `DATABASE_URL`, wraps it in `PrismaPg`, and constructs `PrismaClient({ adapter })`. An idle pool `'error'` listener prevents silent crashes, and `disconnectDatabase()` drains connections cleanly on shutdown.
- **Transactional Consistency:** `MatchState` uses `matchId` as its primary key in a 1-to-1 relationship with `Match` so ball insertion (`Ball`) and scoreboard updates (`MatchState`) execute atomically inside the same `prisma.$transaction(...)`.
- **Referential Integrity:** All 8 foreign keys enforce `ON DELETE CASCADE` and `ON UPDATE CASCADE` at the PostgreSQL level, ensuring zero orphaned state, deliveries, predictions, chat messages, or AI commentary rows.

---

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    User {
        string id PK
        string name
        string email UK
        string passwordHash
        UserRole role
        datetime createdAt
        datetime updatedAt
    }

    Match {
        string id PK
        string title
        MatchStatus status
        int currentInnings
        datetime createdAt
        datetime updatedAt
    }

    MatchState {
        string matchId PK, FK
        int innings
        int totalRuns
        int wickets
        int legalBalls
        float runRate
        datetime updatedAt
    }

    Innings {
        string id PK
        string matchId FK
        int inningsNumber
        string battingTeam
        string bowlingTeam
        InningsStatus status
    }

    Ball {
        string id PK
        string matchId FK
        int innings
        int seq
        int overNumber
        int delivery
        int batterRuns
        int extras
        string extraType
        int totalRuns
        boolean legal
        boolean wicket
        string wicketType
        datetime createdAt
    }

    Prediction {
        string id PK
        string userId FK
        string matchId FK
        int innings
        int over
        string bucket
        int points
        datetime createdAt
    }

    ChatMessage {
        string id PK
        string userId FK
        string matchId FK
        string text
        datetime createdAt
    }

    AICommentary {
        string id PK
        string ballId PK_OR_UK, FK
        string content
        AICommentaryStatus status
        datetime createdAt
    }

    Match ||--o| MatchState : "has authoritative state"
    Match ||--o{ Innings : "contains"
    Match ||--o{ Ball : "records deliveries"
    Match ||--o{ Prediction : "receives"
    Match ||--o{ ChatMessage : "hosts"
    User ||--o{ Prediction : "submits"
    User ||--o{ ChatMessage : "posts"
    Ball ||--o| AICommentary : "generates"
```

---

## 3. Enums & Model Descriptions

### Enums
- **`UserRole`**: `FAN`, `ADMIN`
- **`MatchStatus`**: `UPCOMING`, `LIVE`, `INNINGS_BREAK`, `COMPLETED`
- **`InningsStatus`**: `NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`
- **`AICommentaryStatus`**: `PENDING`, `READY`, `FAILED`

### Models

| Model | Primary Key | Nullable Fields | Key Defaults | Purpose |
|---|---|---|---|---|
| `User` | `id` (`uuid`) | None | `role = FAN`, `createdAt = now()` | Stores user profile, unique lowercase email, bcrypt `passwordHash`, and RBAC role. |
| `Match` | `id` (`uuid`, supports `"demo"`) | None | `status = UPCOMING`, `currentInnings = 1`, `createdAt = now()` | Top-level match entity; seeded demo match uses `id = "demo"`. |
| `MatchState` | `matchId` (also FK) | None | `innings = 1`, `totalRuns = 0`, `wickets = 0`, `legalBalls = 0`, `runRate = 0` | Authoritative 1-to-1 live scoreboard for O(1) reads without aggregating all balls. |
| `Innings` | `id` (`uuid`) | None | `status = IN_PROGRESS` | Per-innings batting/bowling team assignments (`inningsNumber` unique per match). |
| `Ball` | `id` (`uuid`) | `extraType`, `wicketType` | `batterRuns = 0`, `extras = 0`, `legal = true`, `wicket = false`, `createdAt = now()` | Append-only delivery log ordered strictly by monotonic `seq` per match. |
| `Prediction` | `id` (`uuid`) | None | `points = 0`, `createdAt = now()` | User over-by-over predictions; unique per `(userId, matchId, innings, over)`. |
| `ChatMessage` | `id` (`uuid`) | None | `createdAt = now()` | Real-time match chat messages linked to author (`User`) and `Match`. |
| `AICommentary` | `id` (`uuid`) | None | `status = PENDING`, `createdAt = now()` | Stores 1-to-1 Gemini commentary linked via unique `ballId`. |

---

## 4. Relationships

- **`Match` -> `MatchState` (1:0..1):** `MatchState.matchId` references `Match.id` (`ON DELETE CASCADE`).
- **`Match` -> `Innings` (1:N):** `Innings.matchId` references `Match.id` (`ON DELETE CASCADE`).
- **`Match` -> `Ball` (1:N):** `Ball.matchId` references `Match.id` (`ON DELETE CASCADE`).
- **`Ball` -> `AICommentary` (1:0..1):** `AICommentary.ballId` references `Ball.id` (`ON DELETE CASCADE`) with a unique index preventing duplicate commentary rows.
- **`User` -> `Prediction` (1:N) & `Match` -> `Prediction` (1:N):** `Prediction.userId` -> `User.id`, `Prediction.matchId` -> `Match.id` (both `ON DELETE CASCADE`).
- **`User` -> `ChatMessage` (1:N) & `Match` -> `ChatMessage` (1:N):** `ChatMessage.userId` -> `User.id`, `ChatMessage.matchId` -> `Match.id` (both `ON DELETE CASCADE`).

---

## 5. Constraints and Indexes

### Unique Constraints (PostgreSQL Unique Indexes)
- `User_email_key` on `"User"(email)` — prevents duplicate email accounts.
- `Innings_matchId_inningsNumber_key` on `"Innings"("matchId", "inningsNumber")` — prevents duplicate innings numbers per match.
- `Ball_matchId_seq_key` on `"Ball"("matchId", seq)` — guarantees strictly unique monotonic sequence numbers per match.
- `Prediction_userId_matchId_innings_over_key` on `"Prediction"("userId", "matchId", innings, over)` — limits each user to one prediction per over.
- `AICommentary_ballId_key` on `"AICommentary"("ballId")` — prevents duplicate AI commentary for the same delivery.

### Performance Indexes
- `User_role_idx` on `"User"(role)`
- `Match_status_idx` on `"Match"(status)`
- `Innings_matchId_idx` on `"Innings"("matchId")`
- `Ball_matchId_innings_seq_idx` on `"Ball"("matchId", innings, seq)` — optimizes incremental history queries (`WHERE "matchId" = $1 AND seq > $2 ORDER BY seq ASC`)
- `Prediction_matchId_innings_over_idx` on `"Prediction"("matchId", innings, over)`
- `Prediction_userId_idx` on `"Prediction"("userId")`
- `ChatMessage_matchId_createdAt_idx` on `"ChatMessage"("matchId", "createdAt")`
- `ChatMessage_userId_idx` on `"ChatMessage"("userId")`

---

## 6. Migration & Seeding Commands

> **PostgreSQL 15+/18 Note:** Non-owner application roles need `USAGE, CREATE` on schema `public` (`GRANT ALL ON SCHEMA public TO <role>;`) before running Prisma Migrate.

```bash
cd server

# Validate Prisma schema syntax and relations
npx prisma validate

# Inspect applied and pending migrations
npx prisma migrate status

# Create and apply a new named migration in development
npx prisma migrate dev --name <migration_name>

# Regenerate Prisma Client after schema changes
npx prisma generate

# Run idempotent seed script (creates demo match, initial MatchState, initial Innings)
npm run db:seed
```

To optionally seed an `ADMIN` user without hardcoding credentials, provide `ADMIN_EMAIL` and `ADMIN_PASSWORD` (minimum 8 characters) in your shell environment when running `npm run db:seed`.

---

## 7. Useful SQL Verification Queries

```sql
-- Verify active database, schema, and PostgreSQL version
SELECT current_database(), current_schema(), version();

-- List all tables and applied Prisma migrations
\dt
SELECT migration_name, finished_at, applied_steps_count
FROM "_prisma_migrations"
ORDER BY started_at;

-- Inspect foreign keys and cascade behavior
SELECT
  tc.table_name,
  tc.constraint_name,
  kcu.column_name,
  ccu.table_name AS foreign_table,
  ccu.column_name AS foreign_column,
  rc.delete_rule
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
JOIN information_schema.referential_constraints rc
  ON tc.constraint_name = rc.constraint_name AND tc.table_schema = rc.constraint_schema
WHERE tc.table_schema = 'public'
  AND tc.constraint_type = 'FOREIGN KEY'
ORDER BY tc.table_name;

-- Inspect all indexes and unique constraints
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
ORDER BY tablename, indexname;

-- Verify seeded demo match, MatchState, and Innings
SELECT id, title, status, "currentInnings" FROM "Match" WHERE id = 'demo';
SELECT * FROM "MatchState" WHERE "matchId" = 'demo';
SELECT * FROM "Innings" WHERE "matchId" = 'demo' ORDER BY "inningsNumber";

-- Verify User records without exposing full password hashes
SELECT id, name, email, role, left("passwordHash", 7) AS hash_prefix, length("passwordHash") AS hash_len
FROM "User";
```
