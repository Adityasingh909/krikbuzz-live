# Krikbuzz Live — Ask the Match AI Assistant (Day 4)

## 1. Data Readiness Audit & Minimum Schema Changes

Before enabling Q&A, the schema was audited against required cricket facts:
- **Already stored:** `batterRuns`, `extras`, `extraType`, `wicket`, `wicketType`, `innings`, `overNumber`, `delivery` (`Ball`), and authoritative totals (`MatchState`).
- **Gap found:** `Ball` lacked batter and bowler identity columns (`batterName`, `bowlerName`), making `"Who is the top scorer?"` and bowler summaries impossible without inventing facts.
- **Minimum non-breaking change applied:**
  - Added nullable `batterName String?`, `bowlerName String?`, and composite index `@@index([matchId, innings, batterName])` to `Ball` ([`schema.prisma`](../server/prisma/schema.prisma), migration [`20261222194808_add_ball_player_names`](../server/prisma/migrations/20261222194808_add_ball_player_names/migration.sql)).
  - Extended [`scoringService.js`](../server/src/services/scoringService.js) to accept optional player names and updated [`matchSimulator.js`](../server/src/simulator/matchSimulator.js) to record realistic batting/bowling identities per simulated delivery. Historical rows without names remain `null` and trigger explicit `"missing player data"` refusals instead of guesses.

---

## 2. Retrieval-Grounded Pipeline (`POST /api/matches/:id/ask`)

```text
Client Question
  -> 1. JWT Authentication (401)
  -> 2. Question Sanitization & Length Bound <= 300 chars (400)
  -> 3. Per-User Rate Limiter: 10 questions / 60s (429)
  -> 4. Deterministic Intent Classification
  -> 5. Approved Parameterized PostgreSQL Queries (matchId-scoped)
  -> 6. Verdict / Missing-Data / Unsupported Refusal Check
  -> 7. Grounded Facts -> Gemini Phrase Generation (optional, timeout-guarded)
  -> 8. Fact-Consistency Validation + Deterministic Verified Fallback -> HTTP 200 { answer }
```

### Supported Question Intents (`askMatchService.js`)
- **`TOP_SCORER`**: *"Who is the top scorer?"*, *"Which batter scored the most runs?"*
- **`TOTAL_RUNS`**: *"How many runs have been scored?"*, *"What is the current score?"*
- **`TOTAL_WICKETS`**: *"How many wickets have fallen?"*
- **`RUN_RATE`**: *"What is the current run rate?"*
- **`SIXES_COUNT`** / **`FOURS_COUNT`**: *"How many sixes/fours have been hit?"*, *"Who hit the most sixes/fours?"*
- **`COMPLETED_OVERS`**: *"How many overs have been completed?"*
- **`PREVIOUS_OVER`**: *"What happened in the previous over?"* (runs, wickets, extras, bowler, delivery tokens)

### Honest Refusal Categories
- **Empty Match (`EMPTY_MATCH`):** `ballCount === 0` -> reports `"No deliveries have been bowled in ... yet (0/0 in 0.0 overs)."`
- **Zero Value (`ANSWERED`):** e.g., balls bowled with `0` sixes -> explicitly reports `0 sixes` (never confused with missing data).
- **Missing Player / Over Data (`MISSING_DATA`):** `batterName` unset (`null`) or `completedOvers === 0` -> explicitly states the required data is not present yet without guessing names.
- **Historical / External Trivia (`UNSUPPORTED_HISTORICAL`):** e.g., *"What is the highest score in IPL history?"* -> `"I don't have historical IPL statistics in this match's data."`
- **Security / SQL Probes (`UNSUPPORTED_SECURITY`):** rejects raw SQL, schema introspection, or system-prompt exfiltration attempts.

---

## 3. Security & Anti-Hallucination Controls

1. **Zero LLM-Generated SQL:** Questions map strictly to fixed, whitelisted parameterized Prisma / `$queryRaw` queries scoped by `matchId`.
2. **Untrusted Input Boundary:** User questions are length-bounded (`<= 300` chars), cleaned of control chars, and serialized as JSON (`untrusted_question`) separate from `systemInstruction`.
3. **Strict Fact-Contradiction Guard (`validateAnswerAgainstFacts`):** Every numeric token emitted by Gemini is checked against `allowedNumbers`, all `requiredNumbers` must be present, and all `requiredNames` (e.g., real tied/top scorers) must appear.
4. **Resilient Deterministic Fallback:** If Gemini times out (`4000 ms` default), errors, returns contradictory/hallucinated figures, or `GEMINI_API_KEY` is unset, the endpoint returns the pre-computed `deterministicAnswer` directly from PostgreSQL (`HTTP 200`).

---

## 4. API Example

**Request (`Authorization: Bearer <jwt>`):**
```json
{
  "question": "Who is the top scorer?"
}
```

**Response `200 OK`:**
```json
{
  "answer": "Virat Kohli leads scoring with 14 runs.",
  "intent": "TOP_SCORER",
  "status": "ANSWERED"
}
```

---

## 5. Frontend Integration (`AskMatchPanel.jsx`)

- Located inside [`AskMatchPanel.jsx`](../client/src/components/AskMatchPanel.jsx) on the Match Centre page.
- Provides one-click example chips (*"Who is the top scorer?"*, *"How many runs have been scored?"*, *"How many wickets have fallen?"*, *"What happened in the previous over?"*), `<= 300`-char validation, `Enter` single-submit guard, loading indicator, rate-limit (`429`) error banner, and distinct visual status badges (`Verified Match Data`, `Empty Match` / `Missing Data`, and `Unsupported Question`).
