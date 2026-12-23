import { spawnSync } from 'node:child_process'
import {
  loadLocalEnvironment,
  validateLocalEnvironment
} from '../../../tools/setup/src/environment.ts'

const env = loadLocalEnvironment()
validateLocalEnvironment(env)
const result = spawnSync(
  'wrangler',
  [
    'dev',
    'src/local.ts',
    '--ip',
    '127.0.0.1',
    '--port',
    '8787',
    '--local',
    '--env',
    'dev',
    '--var',
    'PUBLIC_LIVE_BASE_URL:' + env.PUBLIC_LIVE_BASE_URL,
    '--var',
    'THUMBNAILS_ENABLED:' + (env.THUMBNAILS_ENABLED ?? 'false'),
    '--compatibility-date',
    '2026-10-12',
    ...process.argv.slice(2)
  ],
  { stdio: 'inherit' }
)
if (result.error) throw result.error
process.exitCode = result.status ?? 1
