import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'

if (process.stdout.isTTY) throw new Error('Pipe the invitation to a private destination, e.g. | pbcopy')
const code = randomUUID()
const digest = createHash('sha256').update(code).digest('hex')
const now = Date.now()
const sql = `INSERT INTO devices (id, name, role, secret, expires)
  SELECT '${randomUUID()}', 'Owner', 'member', '${digest}', ${now + 900_000}
  WHERE NOT EXISTS (SELECT 1 FROM devices WHERE expires IS NULL OR expires > ${now})`
const result = execFileSync('node_modules/.bin/wrangler', [
  'd1', 'execute', 'DB', '--config', '.wrangler/production.json', '--remote', '--json', '--command', sql,
], { encoding: 'utf8' })
const [statement] = JSON.parse(result)
if (!statement.success || statement.meta.changes !== 1) {
  throw new Error('An enrolled browser or an unexpired invitation already exists.')
}
process.stdout.write(code)
