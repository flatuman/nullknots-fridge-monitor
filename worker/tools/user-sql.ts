/**
 * Generates SQL to create users with a PBKDF2 + pepper password, bypassing the web UI.
 * Reads PASSWORD_PEPPER from a .env file and accounts from JSON [{email,name,role,password}].
 * Writes the SQL to <out.sql> (mode 600). Prints no passwords or hashes.
 * Usage: npx tsx tools/user-sql.ts <secrets.env> <users.json> <out.sql>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { hashPassword } from '../src/worker/password';

const [envFile, usersFile, out] = process.argv.slice(2);
const pepper = /^PASSWORD_PEPPER=(.+)$/m.exec(readFileSync(envFile, 'utf8'))?.[1];
if (!pepper) throw new Error('PASSWORD_PEPPER not found');
const users = JSON.parse(readFileSync(usersFile, 'utf8')) as Array<{ email: string; name: string; role: string; password: string }>;
const esc = (s: string) => `'${s.replace(/'/g, "''")}'`;
const now = Date.now();
const sql: string[] = [];
for (const u of users) {
  if (u.password.length < 12) throw new Error('password too short');
  const h = await hashPassword(pepper, u.password);
  sql.push(
    `INSERT INTO users (email, name, role, pw_hash, pw_salt, pw_iter, created_at, updated_at) VALUES (${esc(u.email.toLowerCase())}, ${esc(u.name)}, ${esc(u.role)}, ${esc(h.hash)}, ${esc(h.salt)}, ${h.iter}, ${now}, ${now});`,
  );
}
writeFileSync(out, sql.join('\n') + '\n', { mode: 0o600 });
console.log(`SQL de ${users.length} usuario(s) escrito en ${out}`);
