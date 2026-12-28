// Lineage: only people signed in with GitHub may change documents. Everyone
// may read. The better-auth session cookie arrives with the websocket
// handshake, because the editor and Live share a cookie domain.

import type ShareDB from 'sharedb'
import type { IncomingMessage } from 'node:http'

import type { Editor } from '@allmaps/db/auth'

export type EditorAuthOptions = {
  getEditor: (headers: Headers) => Promise<Editor | null>
  isTrustedOrigin: (origin: string) => Promise<boolean>
  // How long a resolved session is trusted before it is checked again, so a
  // long-lived socket doesn't outlast a sign-out or an expired session
  recheckMs?: number
}

type AgentAuth =
  | { kind: 'server' }
  | { kind: 'anonymous' }
  | {
      kind: 'editor'
      editor: Editor
      headers: Headers
      checkedAt: number
    }

type AuthAgent = { custom: { auth?: AgentAuth } }

const DEFAULT_RECHECK_MS = 60 * 1000

export class EditRefusedError extends Error {
  code = 'ERR_EDIT_REFUSED'

  constructor() {
    super('Sign in with GitHub to edit')
  }
}

export function toHeaders(req: IncomingMessage) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item)
    } else if (value !== undefined) {
      headers.set(name, value)
    }
  }
  return headers
}

async function resolveAgentAuth(
  options: EditorAuthOptions,
  req: IncomingMessage | undefined
): Promise<AgentAuth> {
  // Connections made inside this process (shareDb.connect()) have no request
  if (!req) {
    return { kind: 'server' }
  }

  const headers = toHeaders(req)

  // A page on another site can open a websocket here, and the browser may
  // send our cookie with it. Only trust sessions from our own origins.
  const origin = headers.get('origin')
  if (!origin || !(await options.isTrustedOrigin(origin))) {
    return { kind: 'anonymous' }
  }

  const editor = await options.getEditor(headers)
  if (!editor) {
    return { kind: 'anonymous' }
  }

  return { kind: 'editor', editor, headers, checkedAt: Date.now() }
}

async function getCurrentEditor(
  options: EditorAuthOptions,
  auth: AgentAuth | undefined
): Promise<Editor | 'server' | null> {
  if (!auth || auth.kind === 'anonymous') {
    return null
  }

  if (auth.kind === 'server') {
    return 'server'
  }

  const recheckMs = options.recheckMs ?? DEFAULT_RECHECK_MS
  if (Date.now() - auth.checkedAt > recheckMs) {
    const editor = await options.getEditor(auth.headers)
    if (!editor) {
      return null
    }
    auth.editor = editor
    auth.checkedAt = Date.now()
  }

  return auth.editor
}

export function useEditorAuth(
  shareDb: ShareDB,
  options: EditorAuthOptions
): void {
  shareDb.use('connect', (context, next) => {
    const agent = context.agent as unknown as AuthAgent
    resolveAgentAuth(options, context.req as IncomingMessage | undefined)
      .then((auth) => {
        agent.custom.auth = auth
        next()
      })
      .catch((err) => {
        console.error('Failed to resolve Live session', err)
        agent.custom.auth = { kind: 'anonymous' }
        next()
      })
  })

  shareDb.use('submit', (context, next) => {
    const agent = context.agent as unknown as AuthAgent
    getCurrentEditor(options, agent.custom.auth)
      .then((editor) => {
        if (!editor) {
          next(new EditRefusedError())
          return
        }

        if (editor !== 'server') {
          // Kept with the op in the ops table: who made each change
          const op = context.op as { m?: Record<string, unknown> }
          op.m = {
            ...op.m,
            userId: editor.userId,
            githubId: editor.githubId,
            login: editor.login
          }
        }

        next()
      })
      .catch((err) => {
        console.error('Failed to check Live session', err)
        next(new EditRefusedError())
      })
  })
}
