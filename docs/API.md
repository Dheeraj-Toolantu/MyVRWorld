# API

Base address `/api/v1`, JSON in and out. Input is validated in `server/`, and the definitions there are the exact contract.

- **Sign in:** `POST /auth/login` returns an access token (15 minutes) and a refresh token (30 days, replaced on each use). Send `Authorization: Bearer <accessToken>`.
- **Valuable requests** need an `Idempotency-Key` header of 8 to 80 characters. Repeating a key returns the first result.
- **Errors** look like `{"error":{"code":"INSUFFICIENT_FUNDS","message":"..."}}` with a matching HTTP status.
- **Operations:** `GET /healthz`, and `GET /metrics` from the same machine or with `METRICS_TOKEN`.

## admin

| Method | Path |
|---|---|
| `GET` | `/admin/reports` |
| `POST` | `/admin/reports/:id/dismiss` |
| `GET` | `/admin/players` |
| `POST` | `/admin/players/:id/action` |
| `GET` | `/admin/appeals` |
| `POST` | `/admin/appeals/:id` |
| `GET` | `/admin/audit` |
| `GET` | `/admin/economy` |
| `POST` | `/admin/players/:id/adjust` |
| `GET` | `/admin/catalogue` |
| `PATCH` | `/admin/catalogue/:id` |
| `GET` | `/admin/properties` |
| `POST` | `/admin/properties/:id/recover` |

## auth

| Method | Path |
|---|---|
| `POST` | `/auth/register` |
| `POST` | `/auth/login` |
| `POST` | `/auth/refresh` |
| `POST` | `/auth/logout` |
| `POST` | `/auth/recover` |
| `POST` | `/auth/appeal` |

## business

| Method | Path |
|---|---|
| `GET` | `/business` |
| `POST` | `/business` |
| `POST` | `/business/restock` |
| `POST` | `/business/collect` |
| `PUT` | `/business` |
| `POST` | `/business/:id/buy` |

## cab

| Method | Path |
|---|---|
| `POST` | `/cab/quote` |
| `POST` | `/cab/book` |
| `POST` | `/cab/cancel` |

## catalogue

| Method | Path |
|---|---|
| `GET` | `/catalogue/items` |

## classes

| Method | Path |
|---|---|
| `GET` | `/classes` |
| `POST` | `/classes/:id/complete` |

## client-events

| Method | Path |
|---|---|
| `POST` | `/client-events` |

## courses

| Method | Path |
|---|---|
| `POST` | `/courses/:id/start` |
| `POST` | `/courses/quit` |

## events

| Method | Path |
|---|---|
| `GET` | `/events` |

## hoop

| Method | Path |
|---|---|
| `POST` | `/hoop/throw` |

## inventory

| Method | Path |
|---|---|
| `GET` | `/inventory` |
| `POST` | `/inventory/:id/equip` |
| `POST` | `/inventory/unequip` |
| `PUT` | `/inventory/:id/favourite` |

## jobs

| Method | Path |
|---|---|
| `POST` | `/jobs/:id/start` |
| `POST` | `/jobs/act` |
| `POST` | `/jobs/quit` |

## me

| Method | Path |
|---|---|
| `GET` | `/me` |
| `PATCH` | `/me/profile` |
| `PUT` | `/me/avatar` |
| `GET`, `PUT`, `DELETE` | `/me/face` |
| `PUT` | `/me/privacy` |
| `GET` | `/players/:id/face` |
| `PUT` | `/me/settings` |
| `POST` | `/me/seen` |
| `POST` | `/me/skip-tutorial` |
| `PUT` | `/me/waypoint` |
| `POST` | `/me/notices/:id/acknowledge` |
| `POST` | `/me/appeal` |
| `GET` | `/me/export` |
| `DELETE` | `/me` |

## missions

| Method | Path |
|---|---|
| `GET` | `/missions` |
| `POST` | `/missions/:id/accept` |
| `POST` | `/missions/:id/claim` |

## projects

| Method | Path |
|---|---|
| `GET` | `/projects` |
| `POST` | `/projects/:id/contribute` |

## properties

| Method | Path |
|---|---|
| `GET` | `/properties/available` |
| `GET` | `/properties` |
| `GET` | `/properties/mine` |
| `GET` | `/properties/:id` |
| `POST` | `/properties/:id/purchase` |
| `POST` | `/properties/:id/lease` |
| `POST` | `/properties/:id/lease/cancel` |
| `POST` | `/properties/:id/build` |
| `PUT` | `/properties/:id/visitors` |
| `GET` | `/properties/:id/layout` |
| `PUT` | `/properties/:id/layout` |

## social

| Method | Path |
|---|---|
| `GET` | `/social` |
| `GET` | `/social/nearby` |
| `GET` | `/social/players/:id` |
| `POST` | `/social/requests` |
| `POST` | `/social/requests/:id/respond` |
| `DELETE` | `/social/friends/:id` |
| `PUT` | `/social/friends/:id/favourite` |
| `GET` | `/social/messages/:id` |
| `PUT` | `/social/blocks/:id` |
| `POST` | `/social/report` |
| `POST` | `/social/invitations` |
| `POST` | `/social/invitations/:id/respond` |
| `POST` | `/social/remove-visitor/:id` |

## vehicles

| Method | Path |
|---|---|
| `GET` | `/vehicles` |
| `GET` | `/vehicles/rentals` |
| `POST` | `/vehicles/:id/rent` |
| `POST` | `/vehicles/:id/return` |
| `POST` | `/vehicles/:id/spawn` |
| `POST` | `/vehicles/:id/store` |
| `PUT` | `/vehicles/:id/customisation` |

## wallet

| Method | Path |
|---|---|
| `GET` | `/wallet` |
| `GET` | `/wallet/ledger` |
| `POST` | `/wallet/purchase` |

## Realtime

Connect to `/ws` and send `{"t":"auth","token":"<accessToken>"}` first. Message types are defined in [`shared/protocol.ts`](../shared/protocol.ts). The client sends movement and requests such as `enter`, `chat` and `emote`. The server answers with `snap` (nearby players and vehicles, 10 times a second), `fix` (a corrected position), `zone`, `refresh` (data to reload) and others. A connection may send at most 60 messages a second.

## world

| Method | Path |
|---|---|
| `GET` | `/world` |
| `GET` | `/world/search?q=` |
| `GET` | `/world/tiles/:z/:x/:y` |

Travel uses the realtime message `{ t: 'world', lat, lon, view }`.

## moments

Photos and short videos. Lists and single moments contain only what the caller may see. Picture addresses in them work for that caller only, for two to three hours, and are checked again on every request.

| Method | Path |
|---|---|
| `GET` | `/moments?tab=everyone\|friends\|mine\|theme&user=&before=` |
| `GET` | `/moments/top`, `/moments/near` |
| `POST` | `/moments` with a base64 JPEG. For a video this is its still picture |
| `PUT` | `/moments/:id/video` with the MP4 or WebM itself. The moment appears once this is done |
| `GET`, `PUT`, `DELETE` | `/moments/:id`. `PUT` changes who can see it |
| `GET` | `/moments/:id/media/photo`, `/moments/:id/media/video` |
| `PUT` | `/moments/:id/reaction` |
| `GET`, `POST` | `/moments/:id/comments` |
| `DELETE` | `/moments/comments/:id` |
| `POST` | `/moments/:id/report` |
| `GET` | `/admin/moments` |
| `POST` | `/admin/moments/:id` with `keep` or `remove` |
