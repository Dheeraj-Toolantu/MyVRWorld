# Test evidence

Last run on 2 January 2027, on a 4-core Linux machine without a graphics card.

| Check | Result |
|---|---|
| Type check and production build | Pass |
| Rules and API tests, embedded database | 89 of 89 |
| The same tests on PostgreSQL 16 and Redis | 89 of 89 |
| Browser playtests in Chromium | 180 of 180 checks in 17 stories |
| `npm audit`, production packages | 0 vulnerabilities |

## Required scenarios

| ID | Scenario | Covered by |
|---|---|---|
| TC-01 | Onboarding | `e2e` newcomer, `tests/economy` |
| TC-02 to TC-04 | Purchase, not enough VC, retried request | `tests/economy`, `e2e` shopper |
| TC-05, TC-06 | Two buyers for one plot, edit by a non-owner | `tests/property` |
| TC-07, TC-08 | Car already rented, no cab driver | `tests/play` |
| TC-09 | Disconnect after a purchase | `tests/social` |
| TC-10 | Mission claimed twice | `tests/play` |
| TC-11, TC-12 | Blocked messages, private reports | `tests/social`, `e2e` staff |
| TC-13 | Server restart | `tests/property` and the recovery drill below |
| TC-14 | Graphics settings persist | `e2e` newcomer |
| Added | Own face: camera refused, photo, nothing sent, sharing, teens, blocks, staff removal, deletion | `tests/face`, `e2e` face, with a drawn face as the camera picture |
| Added | Moments: who sees what, teens, blocks, signed addresses, location removal, video, pins, reports, staff review, export, deletion | `tests/moments`, `e2e` moments, moments-film, vr-moments, staff and realworld, with painted pictures and a test pattern |
| Added | Real World: arrival, walls, deliveries, cars, privacy, map service down | `tests/realworld`, `e2e` realworld and vr-world, on saved map tiles |

## Load

100 players for 46 seconds, all moving, reading data and buying once. Server with PostgreSQL 16 and Redis on the same machine as the players, so network delay is not included.

| Measure | Result |
|---|---|
| API response | 4 ms median, 51 ms for the slowest 5 percent |
| Gap between world updates | 100 ms median, 103 ms for the slowest 1 percent (target 100) |
| Server work per update | 4 ms |
| Data per player | 35 KB a second |
| Memory | 264 MB |
| Errors, dropped connections | 0, 0 |
| Purchases completed | 100 of 100 |

## Recovery drill

The server was killed without warning after 15 players had been active. A database dump was restored into an empty database and the server started on it. Users, ledger rows and items matched, and every wallet agreed with its ledger.

## Not measured

- Frame rate on real graphics hardware. Software rendering says nothing useful about it.
- Anything on a physical headset. VR playtests use an emulated Quest 3.
- Behaviour over hours, or over a slow or lossy network.
- The container setup, which has not run yet.
- Firefox and Safari.

Playtests move the player across the city with a server-side shortcut. Walking, driving a full lap, riding a cab and teleporting are done through the real controls.
