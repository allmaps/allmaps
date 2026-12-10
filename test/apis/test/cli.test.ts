import type { CommandUnknownOpts } from '@commander-js/extra-typings'
import { describe, expect, it, vi } from 'vitest'
import { createApiCommand } from '@allmaps/tools-apis'

function silenceOutput(command: CommandUnknownOpts) {
  command.configureOutput({ writeOut: () => {}, writeErr: () => {} })
  for (const child of command.commands) silenceOutput(child)
}

const userArguments = { from: 'user' } as const

describe('API command arguments', () => {
  it.each([
    { args: [], command: 'serve', database: 'pglite' },
    { args: ['--db=postgres'], command: 'serve', database: 'postgres' },
    { args: ['migrate', '--db=pglite'], command: 'migrate', database: 'pglite' }
  ])(
    'routes $args without opening a database',
    async ({ args, command, database }) => {
      const run = vi.fn(async () => {})
      const program = createApiCommand(run)
      await program.parseAsync(args, userArguments)
      expect(run).toHaveBeenCalledExactlyOnceWith({ command, database })
    }
  )

  it.each([
    ['--db=postgres', '--pglite-socket'],
    ['migrate', '--db=postgres'],
    ['seed', '--db=postgres']
  ])('rejects %j before opening a database', async (...args) => {
    const run = vi.fn(async () => {})
    const program = createApiCommand(run)
    silenceOutput(program)
    await expect(program.parseAsync(args, userArguments)).rejects.toMatchObject(
      { exitCode: 1 }
    )
    expect(run).not.toHaveBeenCalled()
  })
})
