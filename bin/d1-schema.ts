// Applies cloudflare/d1.sql to the database cloudflare.config.ts binds as DB, through `cf d1 raw`,
// which takes a database ID. Locally that ID is the one Miniflare gives a D1 binding that names no
// ID, `<binding>-<worker>` (getDefaultBindingIdentifier in miniflare), so this writes the database
// `astro dev` and `astro preview` serve. Remotely it is the UUID `cf d1 list` finds for the name.
import fs from 'node:fs';
import cloudflareConfig from '../cloudflare.config.ts';
import { fromRoot } from '../src/lib/site-root.ts';
import { cli, usageError } from './lib/args.ts';
import { runSync, spawnResult } from './lib/run.ts';

const usage = 'usage: node bin/d1-schema.ts local|remote';
const { positionals } = cli({ usage, allowPositionals: true });
const [target] = positionals;
if (positionals.length !== 1 || (target !== 'local' && target !== 'remote')) usageError(usage);

const { name: worker, env } = cloudflareConfig.worker;
const { name } = env.DB;
if (!name) throw new Error('cloudflare.config.ts names no D1 database for DB');
const sql = fs.readFileSync(fromRoot('cloudflare/d1.sql'), 'utf8');

function remoteId(name: string): string {
  const databases: { uuid: string; name: string }[] = JSON.parse(runSync('cf', ['d1', 'list', '--name', name, '--fields', 'uuid', 'name']));
  const database = databases.find((candidate) => candidate.name === name);
  if (!database) throw new Error(`no D1 database named ${name} in the account`);
  return database.uuid;
}

const id = target === 'local' ? `DB-${worker}` : remoteId(name);
// `--sql=` keeps a statement that starts with `--` from reading as a flag.
const { code } = spawnResult('cf', ['d1', 'raw', id, `--sql=${sql}`, ...(target === 'local' ? ['--local'] : [])], { stdio: 'inherit' });
process.exit(code);
