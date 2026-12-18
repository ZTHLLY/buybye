import { once } from 'node:events'
import { createServer as createVite } from 'vite'
import { start, stop } from './apps/server/index.ts'
import { startMcp } from './mcp/index.ts'

const vite = await createVite({ root: 'apps/web' })
const mcp = startMcp()
let stopping = false

async function shutdown() {
  if (stopping) return
  stopping = true
  mcp.close()
  mcp.closeAllConnections()
  await Promise.all([vite.close(), stop()])
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
await once(mcp, 'listening')
await start()
if (!stopping) {
  await vite.listen()
  vite.printUrls()
}
