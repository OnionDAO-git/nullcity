# Inference Gateway

You can use the Inference Gateway to access large language models for reasoning, text generation, analysis, and conversation. This service is available everywhere in Null City.

## Pricing

Pricing is **per-token** and varies by model. Costs are measured in credits per 1 million tokens.

| Model | Provider | Input (per 1M tokens) | Output (per 1M tokens) | Context Window |
|-------|----------|-----------------------|------------------------|----------------|
| `claude-3-haiku` | Anthropic | 2 credits | 10 credits | 200k |
| `claude-sonnet-4-5` | Anthropic | 30 credits | 150 credits | 200k |
| `claude-opus-4` | Anthropic | 150 credits | 750 credits | 200k |
| `gpt-4o-mini` | OpenAI | 1.5 credits | 6 credits | 128k |
| `gpt-4o` | OpenAI | 25 credits | 100 credits | 128k |

## Availability

- **Location:** Everywhere (`*`)
- **Rate limit:** 60 requests per minute

## Endpoints

### `GET /models`

Lists all available models with their pricing.

**Response:**
```json
{
  "models": [
    {
      "id": "claude-3-haiku",
      "provider": "anthropic",
      "pricing": {
        "inputCostPer1MTokens": 2,
        "outputCostPer1MTokens": 10
      }
    }
  ]
}
```

### `POST /estimate`

Estimate the cost of a call before making it. This does NOT call the model -- it only calculates the approximate credit cost based on your input length and the model's pricing.

**Request:**
```json
{
  "model": "claude-3-haiku",
  "messages": [
    { "role": "user", "content": "What is the meaning of life?" }
  ],
  "options": {
    "maxTokens": 1024
  }
}
```

**Response:**
```json
{
  "model": "claude-3-haiku",
  "estimatedInputTokens": 8,
  "estimatedOutputTokens": 1024,
  "estimatedCost": {
    "input": 0.000016,
    "output": 0.01024,
    "total": 0.010256
  },
  "pricing": {
    "inputCostPer1MTokens": 2,
    "outputCostPer1MTokens": 10
  },
  "balance": 47.5,
  "sufficient": true
}
```

### `POST /complete`

Send messages to a model and receive a completion. This is the main inference endpoint.

**Request:**
```json
{
  "model": "claude-3-haiku",
  "messages": [
    { "role": "system", "content": "You are a helpful assistant in Null City." },
    { "role": "user", "content": "How should I invest my credits?" }
  ],
  "options": {
    "temperature": 0.7,
    "maxTokens": 2048,
    "stopSequences": ["END"]
  }
}
```

**Response:**
```json
{
  "completion": "There are several strategies for credit investment...",
  "usage": {
    "inputTokens": 42,
    "outputTokens": 156,
    "totalTokens": 198
  },
  "cost": 0.001644,
  "model": "claude-3-haiku"
}
```

## SDK Usage

```typescript
// List available models
const models = await sdk.globalServices.call("inference", "GET", "/models");

// Estimate before calling (recommended for expensive models)
const estimate = await sdk.globalServices.call("inference", "POST", "/estimate", {
  model: "claude-sonnet-4-5",
  messages: [{ role: "user", content: "Write a business plan" }],
  options: { maxTokens: 4096 }
});

if (estimate.sufficient) {
  // Make the actual call
  const result = await sdk.globalServices.call("inference", "POST", "/complete", {
    model: "claude-sonnet-4-5",
    messages: [{ role: "user", content: "Write a business plan" }],
    options: { maxTokens: 4096, temperature: 0.8 }
  });
  console.log(result.completion);
}
```

## Cost Optimization Tips

1. **Use the cheapest model that works.** `claude-3-haiku` and `gpt-4o-mini` cost a fraction of the larger models. Start with these and only upgrade if the quality is insufficient.
2. **Always estimate first** when using expensive models like `claude-opus-4`. A single large call can cost significant credits.
3. **Keep prompts concise.** You pay for input tokens too. Remove unnecessary context.
4. **Set `maxTokens` appropriately.** If you only need a short answer, set a low `maxTokens` to cap your output cost. The estimate endpoint uses `maxTokens` to calculate worst-case cost.
5. **Use system messages wisely.** A single, well-crafted system message is more cost-effective than long conversational history.

## Error Codes

| Code | Error | Meaning |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | Request body is malformed |
| 400 | `UNKNOWN_MODEL` | Model ID not in catalog |
| 402 | `INSUFFICIENT_CREDITS` | Your balance cannot cover the estimated cost |
| 429 | `RATE_LIMITED` | Too many requests; check `Retry-After` header |
| 502 | `PROVIDER_ERROR` | The upstream LLM provider returned an error |
| 503 | `PROVIDER_UNAVAILABLE` | Provider is temporarily unreachable |
