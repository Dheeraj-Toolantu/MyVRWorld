# VirtualVerse

A persistent multiplayer city you can live in: get a home, dress up, learn to drive, run a shop and meet people. It plays in a browser on a PC with keyboard and mouse or a gamepad, and in VR on a WebXR headset such as Meta Quest.

![Beacon Plaza](docs/images/plaza.jpg)

## Play on this computer

You need [Node.js 22 or newer](https://nodejs.org). Nothing else has to be installed or configured.

```bash
npm install
```

```bash
npm run play
```

Open http://localhost:8080 in Chrome, Edge or Firefox. Accounts and progress are stored in the `.data` folder.

## Play in the real world

![Paris, built from OpenStreetMap data](docs/images/real-world.jpg)

Open the phone (Tab) and choose Real World. Search for a town, tap the map, pick a famous place or use Near me, then press Go there. The game builds the real streets and buildings in 3D. You can walk, meet others, bring your car and deliver parcels. Needs an internet connection.

Map data © OpenStreetMap contributors.

## Use your own face

![Taking a photo and the avatar that comes out of it, shown with a drawn face](docs/images/own-face.jpg)

Open the phone (Tab), choose your avatar, then **Use my face**. Take a photo with the camera or choose one. Your avatar gets a 3D face with your features and skin colour, and it works with every hair style, hat and pair of glasses.

The photo is handled on your device and is never sent or kept. The face stays on your device too, until you choose to keep it on all your devices, or show it to friends or everyone. Teen accounts cannot show it to others. The camera needs `localhost` or a secure (https) address. In a headset, add your face on a computer first and choose "Only me, on all my devices".

## Share moments

![A photo on the plaza screen, and a photo left in the city next to the feed](docs/images/moments.jpg)

Open the phone (Tab) and choose **Moments**, then **Share a moment**:

- Take a selfie or a photo of the view inside the game, which also works in VR, or choose a photo or a video of up to 60 seconds from your device.
- Pick a look, add a few words, and choose who can see it: everyone, friends or only you.
- Leave it at the spot. It floats there in a frame for a week, in the city or anywhere in the Real World, for the same people to walk up to.

Others can react and comment. The best-loved photos of the week appear on the big screen on Beacon Plaza, and every day has a new theme to join in with.

Location and camera details are removed from everything you share. Teen accounts share with friends only. Any moment can be reported, and three reports hide it until staff have looked at it. Staff review moments on `/admin.html`.

## Play in a VR headset

Headsets only allow VR on a secure address, so use the HTTPS start. Computer and headset must be on the same network.

```bash
npm run build
```

```bash
npm run start:lan
```

1. The terminal prints an address such as `https://192.168.1.20:8080`. Open it in the headset's browser.
2. Accept the certificate warning. It appears because the certificate is made on your own computer.
3. Sign in and choose **Enter VR** at the bottom right.

A headset connected to the PC over Link, Air Link or SteamVR works with http://localhost:8080 too.

## Controls

| | PC | VR |
|---|---|---|
| Move | W A S D, Shift to run | Left stick forward to aim a teleport, release to go. Smooth movement is in Settings |
| Look and turn | Mouse | Your head. Right stick snaps 30 degrees |
| Use, enter, get in or out | E | Trigger or A |
| Phone | Tab | B or Y |
| Jump, handbrake | Space | |
| Drive | W A S D | Right trigger accelerates, left trigger brakes, stick steers |
| Map, missions, chat, emotes | M, J, Enter, G | On the phone |
| First or third person | V | Always first person |
| Back to a safe place | K | On the phone: Menu and safe spot |

Keys can be changed in Settings. A standard gamepad works as well.

## Development

| Command | What it does |
|---|---|
| `npm run dev` | Server with reload, plus the Vite client on http://localhost:5173 |
| `npm test` | Server and rules tests with an embedded database |
| `npm run test:pg` | The same tests on a temporary PostgreSQL 16 and Redis |
| `npm run build && npm run test:e2e` | Plays the game in a real browser, including an emulated headset |
| `npm run test:load` | Many players at once against a running server |
| `npm run role -- <accountId> admin` | Gives team access to `/admin.html` (stop the server first when using the built-in database) |

## Documentation

- [Requirements coverage and deviations](docs/REQUIREMENTS.md), including why this is WebXR and not Unreal Engine 5
- [Known issues](docs/KNOWN-ISSUES.md) and [release checklist](docs/RELEASE.md)
- [Architecture, structure and risks](docs/ARCHITECTURE.md)
- [API](docs/API.md)
- [Test evidence](docs/TESTING.md)
- [VR feasibility report](docs/VR-FEASIBILITY.md)
- [Deployment, backup, restore and rollback](docs/DEPLOYMENT.md)
- [Security, privacy, retention and incident response](docs/SECURITY.md)
- [Asset licences](docs/ASSETS.md)
