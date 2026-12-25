// Full copy of the database records into backups/full-<date-time>/.
// Uploaded files (KYC documents, payment proofs, photos) are not included.
//
// Run from the project folder with a Supabase access token:
//   PowerShell:  $env:SUPABASE_ACCESS_TOKEN="sbp_..."; node scripts/backup.mjs
//
// The output holds personal and bank details. Keep it somewhere private.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

if (!process.env.SUPABASE_ACCESS_TOKEN) {
  console.error('Set SUPABASE_ACCESS_TOKEN first (Supabase dashboard -> Account -> Access Tokens).')
  process.exit(1)
}
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
const dir = path.join('backups', `full-${stamp}`)
fs.mkdirSync(dir, { recursive: true })

function query(sql) {
  const file = path.join(dir, '_query.sql')
  fs.writeFileSync(file, sql)
  const out = execFileSync('npx', ['--no-install', 'supabase', 'db', 'query', '--linked', '--output-format', 'json', '-f', `"${file}"`], {
    shell: true,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    timeout: 300000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  fs.rmSync(file)
  const start = out.indexOf('{')
  return JSON.parse(out.slice(start, out.lastIndexOf('}') + 1)).rows
}

const tables = query(`select table_schema || '.' || table_name as t from information_schema.tables
  where table_type = 'BASE TABLE' and table_schema in ('public', 'events') order by 1`).map((r) => r.t)
const quoted = (t) => t.split('.').map((p) => `"${p}"`).join('.')
const big = ['public.payment_webhook_events', 'public.audit_logs', 'events.event_log']

let total = 0
const save = (name, rows) => {
  fs.writeFileSync(path.join(dir, `${name.replace(/[^\w.]+/g, '_')}.json`), JSON.stringify(rows))
  total += rows.length
}
const small = tables.filter((t) => !big.includes(t))
const [all] = query(`select ${small.map((t, i) => `(select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from ${quoted(t)} x) as c${i}`).join(', ')}`)
small.forEach((t, i) => save(t, all[`c${i}`]))
for (const t of tables.filter((t) => big.includes(t))) {
  // In pages, so a large table cannot overflow one answer.
  const rows = []
  for (let offset = 0; ; offset += 2000) {
    const [r] = query(`select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as rows from (select * from ${quoted(t)} order by 1 limit 2000 offset ${offset}) x`)
    rows.push(...r.rows)
    if (r.rows.length < 2000) break
  }
  save(t, rows)
}
console.log(`Saved ${tables.length} tables, ${total} records, to ${dir}`)
