import { setContext, getContext } from 'svelte'

// Lineage: who is signed in, read from the REST API's root endpoint. The
// session cookie is shared across the instance's subdomains, so the editor
// sends it with credentials: 'include'.

const SESSION_KEY = Symbol('session')

type SessionUser = {
  id: string
  name: string
  slug?: string | null
  canEdit?: boolean
}

type LoginProvider = {
  provider: string
  url: string
}

type RestRoot = {
  user?: SessionUser
  loginProviders?: LoginProvider[]
  logout?: string
}

export class SessionState {
  #apiBaseUrl: string

  #loaded = $state(false)
  #user = $state<SessionUser>()
  #githubLoginUrl = $state<string>()
  #logoutUrl = $state<string>()

  constructor(apiBaseUrl: string) {
    this.#apiBaseUrl = apiBaseUrl
    this.refresh()
  }

  async refresh() {
    try {
      const response = await fetch(`${this.#apiBaseUrl}/`, {
        credentials: 'include'
      })

      if (!response.ok) {
        throw new Error(`REST API returned ${response.status}`)
      }

      const root = (await response.json()) as RestRoot

      this.#user = root.user
      this.#githubLoginUrl = root.loginProviders?.find(
        ({ provider }) => provider === 'github'
      )?.url
      this.#logoutUrl = root.logout
    } catch (err) {
      console.error('Could not read the session:', err)
      this.#user = undefined
      this.#githubLoginUrl = undefined
      this.#logoutUrl = undefined
    } finally {
      this.#loaded = true
    }
  }

  get loaded() {
    return this.#loaded
  }

  get user() {
    return this.#user
  }

  get canEdit() {
    return Boolean(this.#user?.canEdit)
  }

  loginUrl(returnTo: string) {
    if (this.#githubLoginUrl) {
      const url = new URL(this.#githubLoginUrl)
      url.searchParams.set('returnTo', returnTo)
      return url.href
    }
  }

  logoutUrl(returnTo: string) {
    if (this.#logoutUrl) {
      const url = new URL(this.#logoutUrl)
      url.searchParams.set('returnTo', returnTo)
      return url.href
    }
  }
}

export function setSessionState(apiBaseUrl: string) {
  return setContext(SESSION_KEY, new SessionState(apiBaseUrl))
}

export function getSessionState() {
  const sessionState = getContext<SessionState>(SESSION_KEY)

  if (!sessionState) {
    throw new Error('SessionState is not set')
  }

  return sessionState
}
