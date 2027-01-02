# Requirements coverage and deviations

Measured against the VirtualVerse requirements document, version 1.0.

## Milestones

| Milestone | State | Notes |
|---|---|---|
| M0 Foundation | Done | Build, accounts, city |
| M1 Vertical slice | Done | Onboarding, tutorial, phone, map. The city has all its districts |
| M2 Shopping | Done | Try-on, wardrobe, atomic and idempotent purchases |
| M3 Vehicles | Done | Showroom, ownership, rentals, garage, customisation, driving, races, cabs |
| M4 Property | Done | Purchase, lease, blueprints on plots, furniture editor, visitor rules |
| M5 Social | Done | Friends, parties, filtered chat, mute, block, report, appeals, events. No voice, as the document defers it |
| M6 Progression | Done | Server-verified missions, seven levels, achievements, daily and weekly goals |
| M7 Closed alpha | **Partly done** | Team tools, telemetry, load test, security tests and recovery drill exist. Missing: frame rate on real hardware, a long soak test, an outside security review and a legal review |
| M8 VR exploration | **Partly done** | The full game runs in WebXR and passes tests on an emulated Quest 3. Nothing has been measured on a physical headset |

The project is not declared alpha-ready. [RELEASE.md](RELEASE.md) lists what blocks that.

## Added on request

Real World: a second place to play beside Beacon City. Players choose any spot on Earth and walk or drive through its real streets together. It is not in the document.

Own face: a player can give their avatar their own face from a camera photo. It is not in the document.

Moments: players share photos and short videos with everyone, friends or nobody, and can leave them at a spot in the world. It is not in the document.

## Deviations

| Document | Built | Reason |
|---|---|---|
| Unreal Engine 5 client | TypeScript and Three.js, WebXR for VR | Unreal could not be installed, built or tested where this was made. The project owner chose the WebXR version. Graphics fidelity is lower than Unreal can reach. The server, rules, data and API do not depend on the client |
| Unreal dedicated server | Node.js realtime server over WebSocket | Follows from the client choice. Movement uses reliable, ordered delivery where the document prefers unreliable. On lossy networks this can cause short stalls |
| Managed identity (Cognito) | Built-in accounts with scrypt password hashing, rotating sessions and a recovery code | Avoids a paid service without review. There is no email, so the recovery code is the only way back in |
| S3 object storage | Not used | Shared photos and videos are files in `DATA_DIR/media`, which is enough for one server. Faces are in the database |
| Separate services | One process with separate modules | Simpler to run at prototype scale. See ARCHITECTURE for the limit this sets |
| Distributed tracing | Structured logs, metrics and crash reports | One process has little to trace |
| Ambient traffic and pedestrians | Drawn by each client, not shared | Decoration only. Other players' cars and cabs are shared |
| Mobile | Not supported | The document puts mobile after validation. There are no touch movement controls |

The tutorial's "open your phone" and "read the safety card" steps are reported by the client, because only the client can know them. Every other objective is observed by the server.
