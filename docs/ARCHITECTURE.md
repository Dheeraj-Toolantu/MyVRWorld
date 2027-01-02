# Architecture

```mermaid
flowchart LR
  PC["Browser on PC"] --> C
  HMD["Headset browser (WebXR)"] --> C["Client: Three.js, one UI model drawn as HTML or as a VR panel"]
  C -- "HTTPS /api/v1: purchases, missions, social" --> A["Fastify API"]
  C -- "WebSocket /ws: intent in, nearby state out, 10 times a second" --> H["Realtime hub"]
  A <--> H
  A --> P[("PostgreSQL or embedded PGlite")]
  H --> P
  A --> R[("Redis or memory: rate limits, presence")]
  T["Team tools /admin.html"] --> A
```

## Structure

| Folder | Contents |
|---|---|
| `shared/` | World layout, catalogue, missions, levels, protocol and physics rules used by both sides |
| `server/` | API, realtime hub, economy, moderation, database migrations |
| `client/src/gfx` | City, avatars, cars, interiors, furniture, renderer |
| `client/src/play` | Controls, physics, furniture editor, other players, VR |
| `client/src/ui` | Phone screens, map and heads-up display |
| `client/src/core` | Network, settings, audio, data store |
| `tests/`, `e2e/` | Rules and API tests, browser playtests |

## Real World

Each place is a square of 1.8 km around an origin that is part of the zone name, such as `world:18.922,72.835#1`. `shared/geo.ts` turns the same map tiles into streets, walls and water on the server, which checks every move, and in the client, which draws them. `server/world.ts` fetches tiles from OpenFreeMap, keeps them in `DATA_DIR/tiles`, and is the only part that talks to it. Visitors who pick a spot within 450 m of an occupied area join it. At the edge, players walk on into a new area.

## Own face

`ui/selfie.ts` runs the face tracker on a photo and turns it into a face pack: a 256-pixel picture of the face and 468 points. `gfx/face.ts` builds a mesh from it that closes onto the back of the avatar's skull. `core/faces.ts` keeps the pack on the device. If the player shares it, other clients see only a version number in the player's details and fetch the pack separately. `scripts/face-topology.mjs` writes the list of triangles.

## Moments

`server/moments.ts` holds the feed, pins, reactions, reports and staff review. `server/media.ts` checks files and removes personal details from them. Files are in `DATA_DIR/media`, named after the moment. `core/moments.ts` and `ui/moments.ts` are the client's feed and composer. `gfx/moments.ts` draws the floating frames and the plaza screen, and `gfx/snapshot.ts` takes pictures inside the game, in VR as well. When somebody leaves or deletes a moment, players in that area are told to look again, without saying who or what. A clean-up runs every minute for uploads that never finished and for removed moments whose 30 days are over.

## Principles

- The client sends intent. The server checks distance, speed, level, price and ownership, then applies the change.
- Every VC movement is a ledger row written in the same transaction as what it paid for. The database itself rejects edits to the ledger and a second active owner of a property.
- Purchases carry an idempotency key, so a retry returns the first receipt.
- Players receive only what is near them in the same zone. Interiors and homes are separate zones. Each player's races run in their own instance.
- Screens describe their content once. `ui/dom.ts` draws it as HTML and `ui/canvas.ts` draws it on a panel in VR.

## Risks

| Risk | Effect | Response |
|---|---|---|
| One realtime process | A restart disconnects everyone; one machine limits the number of players | Progress is saved and clients reconnect. To grow, split zones across processes using Redis |
| WebSocket movement on poor networks | Short stalls | Positions are interpolated. WebTransport is the next step |
| Headset performance is unmeasured | Discomfort below 72 FPS | Low preset is the default on headsets. Measure before promising support |
| Word-list chat filter | Misses context and many languages | Report, mute and block exist. Add a managed moderation service before opening to the public |
| Economy balance is untested with real players | Inflation | The economy page shows VC created and spent. Prices can be changed live |
