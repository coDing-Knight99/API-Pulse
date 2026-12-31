# API-Pulse

API-Pulse is a Node.js API gateway and API-management backend. Authenticated users can register upstream services, create API keys, route requests through the gateway, apply Redis-backed rate limits, and inspect request logs and operational metrics.

## Features

- Registration, login, logout, access tokens, and refresh-token rotation
- HTTP-only authentication cookies
- User-owned upstream service registration and management
- API-key creation, listing, and revocation
- Gateway proxying for registered services
- Atomic Redis token-bucket rate limiting by client IP and API-key tier
- Redis-backed request metrics and a retryable request-log stream
- MongoDB persistence for users, services, API keys, logs, and sandbox history
- Sandbox HTTP-request endpoint and health check
- Docker support for the API and Redis

## Stack

- Node.js (ES modules) and Express 5
- MongoDB with Mongoose
- Redis with ioredis
- JSON Web Tokens, bcrypt, cookie-parser, and CORS
- `http-proxy-middleware`
- Axios

## Architecture

```mermaid
flowchart LR
    Client["Frontend / API client"] --> Gateway["Express gateway"]
    Gateway --> Auth["Cookie JWT authentication"]
    Gateway --> Management["Management APIs"]
    Gateway --> Proxy["/service/:service_name"]

    Management --> Mongo[(MongoDB)]
    Management --> Redis[(Redis)]

    Proxy --> KeyAuth["API-key authentication"]
    KeyAuth --> ServiceAuth["Service authorization"]
    ServiceAuth --> Limits["IP and API-key rate limits"]
    Limits --> Queue["Redis log queue"]
    Queue --> Upstream["Registered upstream service"]

    Limits --> Redis
    Queue --> Redis
    Worker["Log worker"] --> Redis
    Worker --> Mongo
```

## Project structure

```text
API-Pulse/
├── gateway-service/
│   ├── index.js                       # Express app, routes, CORS, gateway proxy
│   ├── worker.js                      # Persists Redis Stream entries to MongoDB
│   ├── controllers/
│   │   ├── analytics.controller.js    # Metrics endpoints
│   │   ├── api.controller.js          # API-key endpoints
│   │   ├── log.controller.js          # Log endpoints
│   │   ├── microservice.controller.js # Service-management endpoints
│   │   ├── sandbox.controller.js      # Sandbox and history endpoints
│   │   └── user.controller.js         # Authentication and token refresh
│   ├── db/
│   │   ├── connectDB.js               # MongoDB connection
│   │   └── Redis.js                   # Redis client
│   ├── middlewares/
│   │   ├── auth.middleware.js         # Access-token validation
│   │   ├── aggregation.js             # Request metrics collection
│   │   ├── keyauth.js                 # API-key validation
│   │   ├── serviceauth.js             # Service ownership validation
│   │   ├── ipRateLimiter.js            # IP token bucket
│   │   ├── apikeyRateLimiter.js        # Tier token buckets
│   │   └── Logger.js
│   ├── models/                        # Mongoose models
│   ├── micro-services/user-service.js # Example upstream service
│   └── routes/routes.json             # Example static configuration
├── Dockerfile
├── docker-compose.yml                 # API + Redis for local Docker use
├── package.json
└── testredis.js
```

## Authentication and session renewal

`POST /login` sets two persistent HTTP-only cookies:

| Cookie | Purpose | Lifetime |
| --- | --- | --- |
| `accessToken` | Authorizes protected API endpoints | 15 minutes |
| `refreshToken` | Renews an expired access token and is rotated on use | 10 days |

The refresh token is also stored on the user document. `POST /refreshTokens` validates the refresh token, issues a new pair, and replaces the stored refresh token. `POST /logout` clears both cookies and removes the stored refresh token. Cookie options currently differ between login, refresh, and logout; see the production-readiness notes below.

### Frontend requirements

Every browser request that relies on cookie authentication must include credentials. For example:

```js
// fetch
fetch(`${API_URL}/refreshTokens`, { method: 'POST', credentials: 'include' });

// Axios
axios.post(`${API_URL}/refreshTokens`, {}, { withCredentials: true });
```

On application startup or before a protected-route redirect, call `/refreshTokens` and wait for its result. Redirect to login only after it returns an authentication failure. Calling `/loginstatus` alone will not renew an expired access token.

### Render / production troubleshooting

This is not inherently Render-specific: cookies persist across a browser restart only when the browser accepts them and sends them back to the API. The app enables credentialed CORS and `trust proxy`, but cookie settings are inconsistent: login uses `secure: false` and `sameSite: 'lax'`, while refresh and logout use `secure: true` and `sameSite: 'none'`. Align these settings for the deployment environment before relying on cross-site sessions.

Check these points in the deployed browser's DevTools before changing infrastructure:

1. `FRONTEND_URL` exactly equals the deployed frontend origin, including `https://` and no trailing path. It must match the origin sent by the browser.
2. The frontend uses `credentials: 'include'` / `withCredentials: true` for login, refresh, and protected API calls.
3. The Network response to `/login` contains two `Set-Cookie` headers, and the browser has stored both cookies under the **backend** domain.
4. The request to `/refreshTokens` includes the refresh cookie. A frontend on a different site (for example `*.vercel.app` calling `*.onrender.com`) can be affected by browser third-party-cookie blocking. Hosting the frontend and API under the same site/custom parent domain is the most robust solution.
5. The refresh call runs before the route guard redirects. The endpoint currently validates the refresh cookie directly and does not require an access-token cookie.

For diagnosis, inspect the JSON result from `/refreshTokens`: `refreshTokenMissing` and `forbidden` identify different failure modes. Do not log raw tokens in production.

## Production readiness

The current repository is **not production-ready**. Address these items before exposing the service to untrusted traffic:

- **Authorization:** `POST /edit-service` updates by service ID without checking ownership. API-key metrics endpoints also query by the supplied key ID without verifying that it belongs to the authenticated user. Add owner-scoped database queries to these operations.
- **Outbound request restrictions:** `/sandbox` accepts caller-supplied HTTP and HTTPS URLs. Restrict destinations to approved hosts and block loopback, private, link-local, and cloud metadata addresses to prevent server-side request forgery (SSRF). Apply request timeouts and response-size limits.
- **Authentication cookies:** Use consistent `secure`, `sameSite`, and path options across login, refresh, and logout, selected for the actual deployment. Add CSRF protection appropriate to the cookie-authenticated API.
- **Rate limiting:** Gateway limits now use atomic Redis token buckets. The default IP bucket has capacity 20 and refills at 20 tokens per minute. API-key buckets are Starter 60/minute, Pro 300/minute, and Enterprise 1,000/minute, with the same capacity as each minute's refill allowance. Tune these defaults against real traffic and upstream capacity. IP capacity and refill can be overridden with `IP_RATE_LIMIT_CAPACITY` and `IP_RATE_LIMIT_REFILL_PER_SECOND`. Exhausted buckets return `429`; Redis failures fail closed with `503`.
- **Startup and health:** MongoDB connection errors are logged without stopping startup, and `/health` does not check MongoDB or Redis readiness. Fail startup or expose dependency readiness separately.
- **Log durability:** Request logs use the `queue:logs:stream` Redis Stream and a consumer group. The worker acknowledges entries only after MongoDB writes succeed, reclaims pending entries idle for 60 seconds, and upserts by `request_id` to make retries safe. A unique MongoDB index enforces that ID. Existing documents with duplicate `request_id` values must be cleaned up before the index can be created. Entries left in the former `queue:logs` list are migrated to the stream in batches. Redis persistence and backups still matter: a Redis data loss can lose queued entries.
- **Container hardening:** Docker Compose exposes Redis without authentication, uses the mutable `redis:latest` tag, and does not wait for Redis health. Pin supported image versions and secure or isolate Redis. `keys.json` is ignored by Git but not by `.dockerignore`; exclude it from image builds if it contains credentials.
- **Release checks:** `npm test` is a placeholder and no automated test suite is configured. Add tests for authorization, authentication, proxying, and dependency failures before release.

The `/health` endpoint currently indicates that the HTTP process responds; it is not a readiness check for its database or cache dependencies.

## API overview

### Authentication

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/register` | Create a user account. |
| `POST` | `/login` | Authenticate and set access/refresh cookies. |
| `POST` | `/logout` | Clear the current user's session. |
| `GET` | `/loginstatus` | Check whether the access token is valid. |
| `POST` | `/refreshTokens` | Renew tokens using the refresh cookie. |
| `GET` | `/userdata` | Return the authenticated username and email. |

### Service management

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/register-service` | Register an upstream service. |
| `POST` | `/edit-service` | Update a service. |
| `POST` | `/delete-service` | Delete a service. |
| `GET` | `/services` | List the current user's services. |

### API keys, logs, and metrics

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/create-api-key` | Create an API key; the raw key is returned once. |
| `POST` | `/revoke-api-key` | Deactivate an API key. |
| `GET` | `/api-keys` | List the current user's API keys. |
| `GET` | `/userLogs` | Get recent user logs. |
| `GET` | `/serviceLogs/:service_name` | Get service logs. |
| `GET` | `/apikeyLogs/:apikeyId` | Get API-key logs. |
| `GET` | `/metrics/user` | Get current user metrics. |
| `GET` | `/metrics/userhourlyrequests` | Get today's hourly user requests. |
| `GET` | `/metrics/service/:service_name` | Get current service metrics. |
| `GET` | `/metrics/servicehourlyrequests/:service_name` | Get hourly service metrics. |
| `GET` | `/metrics/servicedailymetrics/:service_name` | Get seven-day service metrics. |
| `GET` | `/metrics/apikey/:apikeyId` | Get current API-key metrics. |
| `GET` | `/metrics/apikeyhourlymetrics/:apikeyId` | Get hourly API-key metrics. |
| `GET` | `/metrics/apikeydailymetrics/:apikeyId` | Get seven-day API-key metrics. |

### Gateway, sandbox, and health

| Method | Endpoint | Description |
| --- | --- | --- |
| `ANY` | `/service/:service_name/*` | Proxy to a registered service. Requires `x-api-key`. |
| `POST` | `/sandbox` | Send a test HTTP request and store its history. |
| `GET` | `/sandbox/recent-requests` | Get recent sandbox requests. |
| `GET` | `/health` | Return API health, uptime, and timestamp. |

For a registered `user-service` with URL `http://localhost:3001`, this request:

```bash
curl http://localhost:3000/service/user-service/users \
  -H "x-api-key: YOUR_API_KEY"
```

is forwarded to `http://localhost:3001/users`.

## Configuration

Create `.env` in the project root:

```env
PORT=3000
FRONTEND_URL=http://localhost:5173
MONGO_URI=mongodb://localhost:27017/api-pulse
REDIS_URL=redis://localhost:6379
ACCESS_TOKEN_SECRET=replace_with_a_long_random_secret
REFRESH_TOKEN_SECRET=replace_with_a_different_long_random_secret
ACCESS_TOKEN_EXPIRY=15m
REFRESH_TOKEN_EXPIRY=10d
```

When using Docker Compose, use `REDIS_URL=redis://redis:6379`. For a TLS Redis provider such as Layerbase, use the provider's `rediss://` connection string and set the TLS SNI server name to the Redis hostname in the ioredis options. Never commit connection credentials. MongoDB is not included in `docker-compose.yml`; configure a reachable MongoDB instance.

## Run locally

Requirements: Node.js 20+, MongoDB, Redis, and npm.

```bash
npm install
npm run dev
```

The API listens on `http://localhost:3000` by default. For a production-style start:

```bash
npm start
```

To run the API and Redis with Docker:

```bash
docker compose up --build
```

## Example upstream service

Run the included example in a separate terminal:

```bash
node gateway-service/micro-services/user-service.js
```

It listens on port `3001`. Register it with:

```json
{
  "service_name": "user-service",
  "url": "http://localhost:3001"
}
```

## Notes

- API keys are generated as random values, hashed with SHA-256, and stored in MongoDB. Keep the raw key when it is returned; it cannot be retrieved later.
- Gateway requests must send the raw key in the `x-api-key` header.
- Metrics are stored in Redis with hourly, daily, and global keys. Request logs are queued in Redis and written to MongoDB by the background worker.
- Token bucket updates run in Redis atomically, so concurrent requests and multiple gateway instances share the same quota state. Rate-limit rejections include `Retry-After`.
- The log worker writes stream entries to MongoDB before acknowledging them. Retried writes are deduplicated using each log's `request_id`; this is log-write idempotency and does not make upstream API requests idempotent.
- `npm test` is currently a placeholder; no automated test suite is configured.
