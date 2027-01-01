/** Grants or removes team access: npm run role -- <accountId> <player|moderator|admin>. Stop the server first when using the built-in database. */
import path from 'node:path';
import { config } from '../server/config.ts';
import { Db } from '../server/db.ts';
import { audit } from '../server/progress.ts';
const [account, role] = process.argv.slice(2);
if (!account || !['player', 'moderator', 'admin'].includes(role)) { console.error('Usage: npm run role -- <accountId> <player|moderator|admin>'); process.exit(1); }
const db = await Db.open(config.databaseUrl, path.join(config.dataDir, 'db'));
const u = await db.one('UPDATE users SET role=$2 WHERE lower(account_id)=lower($1) RETURNING id', [account, role]);
if (u) await audit(db, null, 'role.change', u.id, { role, via: 'command line' });
console.log(u ? `${account} is now ${role}.` : 'No account has that ID.');
await db.close();
