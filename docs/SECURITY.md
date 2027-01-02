# Security, privacy and incident response

This is an engineering description, not legal advice. Have privacy, consumer, child-safety and virtual-currency rules reviewed before opening to the public in India or elsewhere.

## Protections

- Passwords are hashed with scrypt. Refresh tokens change on every use, and replaying an old one ends the session.
- The server validates every request, checks ownership and limits request rates. The client cannot set prices, rewards or positions.
- Movement and driving are checked against speed, distance and walls. Rejections and unusual earnings are recorded.
- The page's content policy allows only its own scripts, and player text is never treated as HTML.
- No secret is in the client or repository. Production refuses to start without its own `JWT_SECRET`.
- VC cannot be bought, sold or cashed out, and there is no gambling.

## Personal data

| Data | Why | Kept |
|---|---|---|
| Account ID, display name, age band, password hash | Sign-in and age-appropriate settings | Until the account is deleted |
| Avatar, progress, purchases, homes | The game itself | Until deletion. Ledger rows stay under an anonymous ID |
| Own face: a 256-pixel picture of the face only, and its shape. Stored only if the player chooses to keep it on all devices or to share it | The player's avatar | Until the player removes it, staff remove it, or the account is deleted |
| Direct messages | Delivery and history | Until either person's account is deleted |
| Public and party chat | Delivery | Not stored |
| Reports, with up to ten recent direct messages from the reported player to the reporter, and moderation decisions | Safety and appeals | No automatic deletion yet |
| Crash reports and frame rate | Fixing problems | 30 days |
| Audit log | Abuse and economy investigations | No automatic deletion yet |

No email address, real name, birthday or payment data is requested. Location is asked for only when a player presses Near me in the Real World screen. The browser rounds it to about two kilometres before anything is sent. The last place visited is saved with the session, like any position in the game. Map tiles are fetched by this server, so the map provider never sees a player's address or identity. People under 13 are turned away and nothing is stored. Teens get stricter privacy. Players can export or delete their data under Profile or Privacy. Backups keep deleted data until they expire.

**Recovery:** the code shown at sign-up is the only way back in without the password. Staff cannot read it.

## Own face

- The photo is processed in the browser by a face tracker served from this site. The photo is never sent or saved. Its maker's usage log is disconnected in `vite.config.ts`, and the page's content policy blocks it as well.
- Everything outside the face is painted over before the result is saved. The result stays in the browser's storage unless the player chooses otherwise.
- The server accepts only a small square JPEG and a fixed number of points. It gives a face only to people the player chose, never to someone who is blocked, and not to others for teen accounts.
- The game asks for a picture of the player only, but it cannot prove that. Players can report a face. Staff can remove it, which also stops sharing for 30 days unless an appeal succeeds.
- A player who has seen a face could have copied it. The sharing screen says so.
- A face is personal data, and in some places biometric data. Get legal advice on consent and notices before opening to the public.

## Incident response

For every incident, write down the time, what was seen and who decided what. Save the audit log before changing anything.

| Incident | First steps | Then |
|---|---|---|
| Account takeover | Suspend the account. Ask the owner to use the recovery code | Review its ledger, return lost items with an audited adjustment, lift the suspension |
| Economy exploit | Make the affected item unavailable, or stop the server if VC is still leaking | Find accounts on the Economy page, correct balances with adjustments, never by editing tables, add a test, release |
| Data incident | Take the server offline, keep logs and a database copy | Change `JWT_SECRET` (signs everyone out) and the database password, get legal advice on notices, inform players |
| Serious report (threat, child safety) | Suspend at once and preserve the report | Hand it to the responsible person the same day, and contact authorities where the law requires |
| Outage | Check `/healthz`, logs and disk space | Restart, or follow the restore steps |

Name a responsible person for each row before an alpha.
