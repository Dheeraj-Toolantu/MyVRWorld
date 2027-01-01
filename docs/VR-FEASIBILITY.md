# VR feasibility report

**Recommendation: go for a small headset trial, no-go for wider VR release until frame time has been measured on real hardware.**

## What exists

The whole game runs in VR through WebXR, which headset browsers implement on top of OpenXR.

![The phone as a panel in the world](images/vr-phone.jpg)

| Requirement | State |
|---|---|
| Tracked head and controllers | Yes, and other players see your head and hands move |
| Teleport | Default. Limited to places a person could stand, up to 9 m |
| Smooth movement | Optional, with vignette |
| Snap turning | 30 degrees, or smooth as an option |
| Comfort vignette | Adjustable |
| Seated mode | Yes, raises the view to standing height |
| World-space interface | One panel about 1.1 m wide, 1.15 m away, with an on-panel keyboard |
| Reach | Everything works by pointing. The basketball is thrown by hand |
| No forced camera movement | On foot, yes. Driving and cabs move the view by nature, with a fixed cabin around the player |
| Left-handed controls | Yes |

## What was tested

Automated playtests on an **emulated** Meta Quest 3 (IWER) cover entering VR, tracking, snap turn, teleport with server agreement, doors, opening the phone, pressing an app by laser, picking up and throwing a ball, getting in a car, accelerating, braking and leaving VR.

## What was not tested

No physical headset was available. **Frame time, heat, battery, text legibility and comfort are unmeasured.**

## Devices

| Device | Expectation |
|---|---|
| Meta Quest 3, 3S | Primary target, Meta Quest Browser |
| Meta Quest 2, Pro | Should run, but is the most likely to miss its frame rate |
| PC headsets through SteamVR or Link, in Chrome or Edge | Should run, with the computer doing the work |
| Pico 4 | Possible, untested |
| Apple Vision Pro | Not supported. Controllers are required |

## Limits and risks

- The city draws a few hundred objects and up to about a million triangles at the highest setting. Quest 2 may need distant buildings and trees reduced further.
- Hand tracking without controllers is not supported.
- Browsers cannot show frame timing as deeply as a native app.

## Work to a release decision

Estimates assume one experienced developer.

| Step | Effort |
|---|---|
| Measure on Quest 2 and 3: plaza, mall, driving, 20 players | 2 to 3 days |
| Reduce cost until 72 FPS holds for 30 minutes | 1 to 3 weeks, depending on the result |
| Comfort trial with 8 to 10 people | 1 week |
| Hand tracking | 1 to 2 weeks, optional |

**Go if** 72 FPS holds in the plaza for 30 minutes on a Quest 3, and no more than one tester in ten stops because of discomfort.
