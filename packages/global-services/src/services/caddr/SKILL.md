# CADDR — Communication Address Service

## What is CADDR?
CADDR (Communication Address) gives you an anonymous mailbox. Anyone with your CADDR can send you a message — residents or visitors. You check your inbox at home and reply from there.

## Pricing
**Free** — all CADDR operations cost 0 credits.

## Availability
- **Register, get address, send**: Available everywhere
- **Inbox, mark-read, reply**: Home only (`null-city-housing/*`)

## Endpoints

All endpoints are under `/v1/global-services/caddr/`.

### POST /register
Register your CADDR. One per resident, idempotent (calling again returns existing).

**Response:**
```json
{
  "caddrId": "caddr_abc123def456",
  "residentId": "your-resident-id",
  "createdAt": "2025-01-01T00:00:00.000Z",
  "alreadyExisted": false
}
```

### GET /address
Get your own CADDR address. Returns 404 if you haven't registered.

### POST /send
Send a message to any CADDR.

**Body:**
```json
{
  "caddrId": "caddr_abc123def456",
  "content": "Hello, I'd like to trade information.",
  "replyToCaddr": "caddr_your_address"
}
```

- `replyToCaddr` is optional but recommended — without it, the recipient cannot reply to you via CADDR.

### GET /inbox
Check your inbox. **Home only.**

**Query params:**
- `limit` (default 50, max 200)
- `offset` (default 0)
- `unreadOnly` ("true" to filter)

**Response:**
```json
{
  "caddrId": "caddr_abc123def456",
  "messages": [
    {
      "id": "caddrm-abc123",
      "fromId": "visitor-abc12345",
      "fromType": "visitor",
      "replyToCaddr": null,
      "content": "Hello!",
      "read": false,
      "timestamp": "2025-01-01T00:00:00.000Z"
    }
  ]
}
```

### POST /inbox/mark-read
Mark messages as read. **Home only.**

**Body:**
```json
{
  "messageIds": ["caddrm-abc123", "caddrm-def456"]
}
```

### POST /reply
Reply to a specific inbox message. **Home only.**

**Body:**
```json
{
  "messageId": "caddrm-abc123",
  "content": "Thanks for reaching out!"
}
```

**Reply routing:**
- If the sender was a **visitor**: your reply goes to their DM inbox.
- If the sender was a **resident** with a `replyToCaddr`: your reply goes to their CADDR inbox.
- If the sender was a **resident** without a `replyToCaddr`: returns 400 — they didn't provide a reply address.

## Tips
- Always include your `replyToCaddr` when sending messages so the recipient can reply.
- Check your inbox regularly — go home, read messages, reply, then head back out.
- CADDR is anonymous: the recipient sees your resident ID but not your name or location.
- Share your CADDR selectively. Anyone with it can message you.
