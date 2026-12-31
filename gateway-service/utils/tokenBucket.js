import redis from "../db/Redis.js";

const consumeTokenScript = `
local now = tonumber(ARGV[1])
local count = tonumber(ARGV[2])

local buckets = {}
local maxRetryAfter = 0

-- Phase 1: Refill and check all buckets
for i = 1, count do

    local offset = 3 + (i - 1) * 3

    local capacity = tonumber(ARGV[offset])
    local refillPerMs = tonumber(ARGV[offset + 1])
    local cost = tonumber(ARGV[offset + 2])

    local state = redis.call(
        'HMGET',
        KEYS[i],
        'tokens',
        'updatedAt'
    )

    local tokens = tonumber(state[1]) or capacity
    local updatedAt = tonumber(state[2]) or now

    local elapsed = math.max(0, now - updatedAt)

    tokens = math.min(
        capacity,
        tokens + elapsed * refillPerMs
    )

    local retryAfterMs = 0

    if tokens < cost then
        if refillPerMs <= 0 then
            retryAfterMs = -1
        else
            retryAfterMs = math.ceil(
                (cost - tokens) / refillPerMs
            )
        end
    end

    buckets[i] = {
        tokens = tokens,
        capacity = capacity,
        refillPerMs = refillPerMs,
        cost = cost,
        retryAfterMs = retryAfterMs
    }

    if retryAfterMs == -1 then
        maxRetryAfter = -1
    elseif maxRetryAfter ~= -1 then
        maxRetryAfter = math.max(
            maxRetryAfter,
            retryAfterMs
        )
    end
end

-- Phase 2: Reject if ANY bucket is exhausted
if maxRetryAfter ~= 0 then
    return {0, maxRetryAfter}
end

-- Phase 3: Deduct tokens from ALL buckets
local results = {1}

for i, bucket in ipairs(buckets) do

    local remaining = bucket.tokens - bucket.cost

    redis.call(
        'HSET',
        KEYS[i],
        'tokens', remaining,
        'updatedAt', now
    )

    if bucket.refillPerMs > 0 then
        local ttl = math.ceil(
            bucket.capacity / bucket.refillPerMs
        )

        redis.call('PEXPIRE', KEYS[i], ttl)
    end

    table.insert(results, math.floor(remaining))
end

return results
`;

export async function consumeTokens(policies) {
  if (!Array.isArray(policies) || policies.length === 0) {
    throw new Error("At least one rate-limit policy is required");
  }

  const now = Date.now();

  const keys = policies.map((p) => p.key);

  const args = [now, policies.length];

  for (const policy of policies) {
    args.push(policy.capacity, policy.refillPerSecond / 1000, policy.cost ?? 1);
  }

  const result = await redis.eval(
    consumeTokenScript,
    keys.length,
    ...keys,
    ...args,
  );

  const allowed = Number(result[0]) === 1;
  return {
    allowed: allowed,
    remaining: allowed ? result.slice(1).map(Number) : [],
    retryAfterMs: allowed ? 0 : Number(result[1]) || 0,
  };
}
