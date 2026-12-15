// Admins are created ONLY from the command line (there is no public admin sign-up).
// Usage: node scripts/create-admin.js you@example.com   (password is asked, hidden)
const readline = require('readline');
const argon2 = require('argon2');
const Database = require('better-sqlite3');
const { initAdminSchema, ARGON } = require('../server/admin');

function ask(q, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => process.stdout.write(s.includes(q) ? s : '*');
    rl.question(q, (a) => { rl.close(); if (hidden) console.log(); resolve(a); });
  });
}

(async () => {
  const email = (process.argv[2] || (await ask('Admin email: '))).trim().toLowerCase();
  const pw = process.env.ADMIN_PASSWORD || (await ask('Password (min 14 chars): ', true));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Invalid email');
  if (pw.length < 14 || pw.length > 128) throw new Error('Password must be 14-128 characters');
  const db = new Database(process.env.DB_PATH || './data/app.db');
  initAdminSchema(db);
  db.prepare('INSERT INTO admins (email, password_hash) VALUES (?, ?)').run(email, await argon2.hash(pw, ARGON));
  console.log(`Admin created: ${email}`);
})().catch((e) => { console.error(e.message.includes('UNIQUE') ? 'That admin already exists' : e.message); process.exit(1); });
