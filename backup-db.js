// Full database backup. Connects directly, so it captures everything the
// public API deliberately withholds: player contact details, expenses,
// inactive open play, and receipt references.
//
// Usage (PowerShell):
//   $env:DATABASE_URL = "<connection string from Supabase - Connect>"
//   node backup-db.js
//
// Usage (bash):
//   DATABASE_URL="<connection string>" node backup-db.js
//
// Get the string from Supabase > Connect > Session pooler (or Direct
// connection) and substitute your database password for [YOUR-PASSWORD].
// The output file is gitignored.

const postgres = require('postgres');
const fs = require('fs');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. See the usage note at the top of this file.');
  process.exit(1);
}

const TABLES = [
  'players',
  'reservations',
  'overrides',
  'open_play',
  'expenses',
  'login_codes',
  'admin_login_attempts',
  'rate_limits'
];

(async () => {
  const sql = postgres(url, { ssl: 'require', max: 1, prepare: false });
  const out = { exported: new Date().toISOString(), scope: 'FULL', tables: {} };
  const counts = {};

  try {
    for (const t of TABLES) {
      try {
        // Table name cannot be parameterised; these are hardcoded above.
        const rows = await sql.unsafe('SELECT * FROM ' + t);
        out.tables[t] = rows;
        counts[t] = rows.length;
      } catch (e) {
        out.tables[t] = { error: e.message };
        counts[t] = 'FAILED: ' + e.message;
      }
    }

    const name = 'db-backup-full-' + new Date().toISOString().slice(0, 10) + '.json';
    fs.writeFileSync(name, JSON.stringify(out, null, 2));

    const bytes = fs.statSync(name).size;
    console.log('Wrote ' + name + '  (' + (bytes / 1024 / 1024).toFixed(2) + ' MB)');
    console.log(JSON.stringify(counts, null, 2));

    if (counts.reservations === 0 && counts.players === 0) {
      console.warn('\nWARNING: everything came back empty. Check the connection string.');
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
})().catch(e => {
  console.error('Backup failed:', e.message);
  process.exit(1);
});
