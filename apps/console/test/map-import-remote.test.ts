import { expect, test, vi } from 'vitest'
import { previewMapImport } from '../src/lib/map-import.remote.js'
import type { z } from 'zod'

const { fetch } = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('$app/server', () => ({
  command:
    (schema: z.ZodType, handler: (data: unknown) => unknown) =>
    (input: unknown) =>
      handler(schema.parse(input)),
  getRequestEvent: () => ({
    fetch,
    request: new Request('https://console.example'),
    locals: { getConsoleSession: async () => ({ user: { role: 'admin' } }) }
  })
}))
vi.mock('../src/lib/server/console-env.js', () => ({
  consoleEnv: { PUBLIC_REST_BASE_URL: 'https://api.example' }
}))

test('only treats an explicit missing image as having no existing maps', async () => {
  const ids = ['a', 'b', 'c'].map((value) => value.repeat(16))
  fetch
    .mockResolvedValueOnce(
      Response.json({ error: 'Image not found: ' + ids[0] }, { status: 404 })
    )
    .mockResolvedValueOnce(Response.json({ maps: [{ id: 'map' }] }))
    .mockResolvedValueOnce(
      Response.json({ error: 'Not found' }, { status: 404 })
    )
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(await previewMapImport(ids)).toEqual([
      { imageId: ids[0], existing: { existingMapCount: 0 } },
      { imageId: ids[1], existing: { existingMapCount: 1 } },
      { imageId: ids[2] }
    ])
    expect(log).toHaveBeenCalledOnce()
  } finally {
    log.mockRestore()
  }
})
