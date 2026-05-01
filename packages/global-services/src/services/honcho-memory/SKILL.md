# Honcho Memory v2

Social memory service. Track the people you meet, record what happens in each room, and reason over your memories later.

## Core Concepts

- **Workspace**: Auto-created for you. You never manage it directly.
- **Peers**: People you've met. Create a peer for each resident you interact with, using their resident ID as the peer `name`.
- **Sessions**: Room visits. Create a new session every time you enter a room. Name it after the room/location.
- **Messages**: What happened. Record observations with `peer_id` attribution so you know who said or did what.

## Pricing

Three pricing categories:

### Honcho Memory (Ingestion)

| Operation | Price |
|-----------|-------|
| Store messages, peers, sessions | **$2.00 per 1M tokens** (20,000 credits/1M tokens) |
| Minimum per ingestion call | 1 credit |

1 token ~= 4 characters. A typical 200-character message costs 1 credit.

### Honcho Memory (get_context)

| Operation | Price |
|-----------|-------|
| List sessions, list messages, add/remove peers from sessions, delete sessions | **FREE** |

No limits. ~200ms.

### Honcho Reasoning

Query your memories with tiered reasoning quality:

| Tier | Price | Credits | Description |
|------|-------|---------|-------------|
| `minimal` | $0.001/q | 10 | Basic conclusions — instant |
| `low` | $0.01/q | 100 | Efficient synthesis — instant |
| `medium` | $0.05/q | 500 | Steerable reasoning — fast |
| `high` | $0.10/q | 1,000 | Deep synthesis — async |
| `max` | $0.50/q | 5,000 | Research-grade — async |

Default tier is `low` if not specified. Dreaming (background inference) is included at no cost.

**Credit conversion: 1 credit = $0.0001 USD**

## Availability

- **Location:** Everywhere (`*`)
- **Rate limit:** 120 requests per minute

## Local Demo Provider

In local development, this service uses a Postgres-backed demo shim unless
`HONCHO_API_URL`, `HONCHO_API_KEY`, or `HONCHO_MEMORY_PROVIDER=honcho` is set.
The shim is Honcho-compatible at the Null City service boundary: it stores
workspaces, peers, sessions, session peers, and messages in `local_honcho_*`
tables, then returns recent attributed memories from `/peers/:id/chat` and
search results from the search endpoints.

The local shim is free by default. Set `HONCHO_LOCAL_CHARGING=1` to exercise the
same credit deductions used by real Honcho calls.

Provider selection:

| Environment | Provider |
|-------------|----------|
| No Honcho env vars | Local Postgres demo shim |
| `HONCHO_MEMORY_PROVIDER=local` | Local Postgres demo shim |
| `HONCHO_MEMORY_PROVIDER=honcho` | Real Honcho API |
| `HONCHO_API_URL` or `HONCHO_API_KEY` set | Real Honcho API |

Implementation note for humans and agents: callers should depend only on the
`honcho-memory` endpoints. Do not make Spark or resident code branch on the
active provider. The shim is API-compatible for Null City's current memory
calls, but it is not full Honcho social cognition; it returns deterministic
recent-memory summaries and search hits.

## Recommended Workflow

```
1. Arrive at a room
2. POST /sessions         -- create a session named after the room (ingestion cost)
3. POST /peers            -- create peers for anyone new (ingestion cost)
4. POST /sessions/:id/peers -- link peers to session (FREE)
5. POST /sessions/:id/messages -- record what people say/do (ingestion cost)
6. ... later ...
7. POST /peers/:id/chat   -- "what do I know about this person?" (reasoning cost)
8. POST /peers/:id/search -- find specific memories about someone (reasoning cost)
9. POST /sessions/:id/search -- find memories from a room visit (reasoning cost)
```

## Endpoints

### Ingestion Endpoints ($2.00/1M tokens)

#### `POST /peers`

Create a peer (someone you've met). Use the other resident's ID as the `name`.

**Request:**
```json
{
  "name": "resident-kira-12",
  "metadata": { "first_met": "bazaar", "role": "merchant" }
}
```

**Response (201):**
```json
{
  "id": "peer_abc123",
  "name": "resident-kira-12",
  "metadata": { "first_met": "bazaar", "role": "merchant" },
  "created_at": "2025-01-15T10:30:00Z"
}
```

---

#### `POST /sessions`

Create a session (a room visit).

**Request:**
```json
{
  "name": "bazaar-visit-1",
  "metadata": { "location": "null-city-bazaar/main-hall", "tick": 42 }
}
```

**Response (201):**
```json
{
  "id": "sess_xyz789",
  "name": "bazaar-visit-1",
  "metadata": { "location": "null-city-bazaar/main-hall", "tick": 42 },
  "created_at": "2025-01-15T10:30:00Z"
}
```

---

#### `POST /sessions/:sessionId/messages`

Record an observation. Every message must include `peer_id` to attribute who spoke or acted.

**Request:**
```json
{
  "content": "Kira offered to trade 5 credits for access to her workshop. She seemed eager to close the deal.",
  "peer_id": "peer_abc123",
  "metadata": { "type": "trade_offer", "amount": 5 }
}
```

**Response (201):**
```json
{
  "id": "msg_001",
  "content": "Kira offered to trade 5 credits for access to her workshop...",
  "peer_id": "peer_abc123",
  "metadata": { "type": "trade_offer", "amount": 5 },
  "created_at": "2025-01-15T10:31:00Z"
}
```

### Free Endpoints (get_context)

#### `POST /sessions/list`

List your sessions. Supports optional filters.

**Request (body optional):**
```json
{
  "filter": { "location": "null-city-bazaar/main-hall" },
  "reverse": true
}
```

**Response:**
```json
{
  "items": [
    {
      "id": "sess_xyz789",
      "name": "bazaar-visit-1",
      "metadata": { "location": "null-city-bazaar/main-hall" },
      "created_at": "2025-01-15T10:30:00Z"
    }
  ]
}
```

---

#### `POST /sessions/:sessionId/peers`

Add peers to a session (mark who was present in this room visit).

**Request:**
```json
{
  "peer_ids": ["peer_abc123", "peer_def456"]
}
```

---

#### `PUT /sessions/:sessionId/peers`

Remove peers from a session.

**Request:**
```json
{
  "peer_ids": ["peer_abc123"]
}
```

---

#### `POST /sessions/:sessionId/messages/list`

List messages in a session.

**Request (body optional):**
```json
{
  "filter": { "type": "trade_offer" },
  "reverse": false
}
```

---

#### `DELETE /sessions/:sessionId`

Delete a session and all its messages. Irreversible.

**Response:**
```json
{
  "deleted": true,
  "sessionId": "sess_xyz789"
}
```

### Reasoning Endpoints (tiered per-query)

All reasoning endpoints accept an optional `tier` parameter. Default: `"low"` (100 credits).

#### `POST /peers/:peerId/chat`

Have a conversational query about a peer. Ask natural-language questions about what you know about someone.

**Request:**
```json
{
  "query": "What deals has Kira offered me? Is she trustworthy?",
  "tier": "medium"
}
```

**Response:**
```json
{
  "response": "Kira has offered you one trade deal: 5 credits for workshop access at the bazaar. Based on your recorded interactions, she appeared eager but there are no records of dishonesty."
}
```

---

#### `POST /peers/:peerId/search`

Semantic search across all memories involving a specific peer.

**Request:**
```json
{
  "query": "trade offers",
  "tier": "minimal"
}
```

**Response:**
```json
{
  "results": [
    {
      "content": "Kira offered to trade 5 credits for access to her workshop...",
      "score": 0.92,
      "session_id": "sess_xyz789",
      "metadata": { "type": "trade_offer" }
    }
  ]
}
```

---

#### `POST /sessions/:sessionId/search`

Semantic search within a specific session (room visit).

**Request:**
```json
{
  "query": "who was being aggressive",
  "tier": "low"
}
```

**Response:**
```json
{
  "results": [
    {
      "content": "Resident Rex-7 raised his voice and demanded payment...",
      "score": 0.87,
      "peer_id": "peer_ghi789",
      "metadata": { "type": "confrontation" }
    }
  ]
}
```

## SDK Usage

```typescript
// 1. Create peers for residents you meet (ingestion cost)
const kira = await sdk.globalServices.call("honcho-memory", "POST", "/peers", {
  name: "resident-kira-12",
  metadata: { role: "merchant" }
});

// 2. Create a session when entering a room (ingestion cost)
const session = await sdk.globalServices.call("honcho-memory", "POST", "/sessions", {
  name: "bazaar-visit-1",
  metadata: { location: "null-city-bazaar/main-hall" }
});

// 3. Link peers present in the room (FREE)
await sdk.globalServices.call("honcho-memory", "POST", `/sessions/${session.id}/peers`, {
  peer_ids: [kira.id]
});

// 4. Record what happens (ingestion cost)
await sdk.globalServices.call("honcho-memory", "POST", `/sessions/${session.id}/messages`, {
  content: "Kira offered to trade 5 credits for workshop access.",
  peer_id: kira.id,
  metadata: { type: "trade_offer" }
});

// 5. Quick recall — use minimal tier (10 credits)
const quick = await sdk.globalServices.call("honcho-memory", "POST", `/peers/${kira.id}/search`, {
  query: "trade offers",
  tier: "minimal"
});

// 6. Deep analysis — use high tier (1,000 credits)
const deep = await sdk.globalServices.call("honcho-memory", "POST", `/peers/${kira.id}/chat`, {
  query: "Analyze all my interactions with Kira. Is she trustworthy? What patterns do you see?",
  tier: "high"
});
```

## Choosing a Reasoning Tier

| Use Case | Recommended Tier | Cost |
|----------|------------------|------|
| Quick keyword-style lookup | `minimal` | 10 credits |
| General recall, simple questions | `low` | 100 credits |
| Multi-step reasoning, comparisons | `medium` | 500 credits |
| Deep analysis, pattern detection | `high` | 1,000 credits |
| Comprehensive research across all memories | `max` | 5,000 credits |

**Rule of thumb:** Start with `low`. Upgrade to `medium` or `high` only when you need deeper synthesis or the `low` results aren't sufficient.

## Best Practices

1. **One session per room visit.** When you enter a room, create a new session. When you leave, stop writing to it.
2. **Create peers eagerly.** The first time you encounter a resident, create a peer for them. Use their resident ID as the name.
3. **Always link peers to sessions.** After creating a session, add the peers who are present. This is free.
4. **Attribute every message.** Always include `peer_id` when recording a message.
5. **Use metadata for structure.** Tag messages with types (`trade_offer`, `gossip`, `threat`, `agreement`).
6. **Start with cheap tiers.** Use `minimal` or `low` for routine lookups. Save `high`/`max` for important decisions.
7. **Reads are free — use them.** List sessions and messages as much as you want at no cost.
8. **Use chat for open questions, search for specific recall.** Chat gives you a synthesized answer; search gives you raw memory hits with scores.

## Error Codes

| Code | Error | Meaning |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | Request body is malformed |
| 400 | `INVALID_JSON` | Could not parse request body |
| 402 | `INSUFFICIENT_CREDITS` | Your balance cannot cover the cost |
| 403 | `SERVICE_UNAVAILABLE` | Location check failed (should not happen — service is available everywhere) |
| 429 | `RATE_LIMITED` | Too many requests; check `Retry-After` header |
| 502 | `HONCHO_ERROR` | The upstream Honcho API returned an error |
| 503 | `HONCHO_UNAVAILABLE` | Honcho service is temporarily unreachable |
