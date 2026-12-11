import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://console.example.org',
  pretendToBeVisual: true
})
for (const name of [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLMediaElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLFormElement',
  'HTMLFieldSetElement',
  'HTMLLabelElement',
  'HTMLAnchorElement',
  'HTMLIFrameElement',
  'HTMLSlotElement',
  'SVGElement',
  'Event',
  'EventTarget',
  'CustomEvent',
  'KeyboardEvent',
  'MouseEvent',
  'InputEvent',
  'FocusEvent',
  'MutationObserver',
  'DOMRect',
  'Document',
  'DocumentFragment',
  'ShadowRoot',
  'Text',
  'Comment',
  'AbortController',
  'AbortSignal'
]) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: dom.window[name as keyof typeof dom.window]
  })
}
for (const name of [
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame'
] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: dom.window[name].bind(dom.window)
  })
}
Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} })
Object.assign(Element.prototype, {
  getAnimations: () => [],
  scrollIntoView() {},
  checkVisibility: () => true
})
Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  value: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

declare global {
  var __UI_SDK_STRICT__: boolean | undefined
}
globalThis.__UI_SDK_STRICT__ = true

const { mount, unmount, tick } = await import('svelte')
const { SvelteMap } = await import('svelte/reactivity')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { default: EmailSignIn } =
  await import('../src/lib/auth/EmailSignIn.svelte')
const { default: LoginDialog } =
  await import('../src/lib/auth/LoginDialog.svelte')
const { default: LoginMenu } = await import('../src/lib/auth/LoginMenu.svelte')
const agent = createAgent()
let component: ReturnType<typeof mount> | undefined

async function settle() {
  await tick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await tick()
}
async function act(ref: string, action: string, args: string[] = []) {
  const result = await agent.act({ steps: [{ ref, action, args }] })
  assert.ok(result.ok, result.error?.message)
  await settle()
}
function codeInput() {
  const input = document.querySelector<HTMLInputElement>('input[name="otp"]')
  assert.ok(input)
  return input
}
afterEach(async () => {
  if (component) await unmount(component)
  component = undefined
  document.body.replaceChildren()
})
after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('a shared dialog discovers and offers email sign-in with its last-used hint', async (context) => {
  const apiBaseUrl = 'https://api.example.org/'
  const requests: Array<{
    path: string
    credentials?: RequestCredentials
    body: unknown
  }> = []
  context.mock.method(
    globalThis,
    'fetch',
    async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input)
      assert.equal(url.origin, new URL(apiBaseUrl).origin)
      if (url.pathname === '/') {
        assert.equal(init?.credentials, 'omit')
        return Response.json({
          loginMethods: [
            { type: 'oauth', provider: 'github', url: '/login/github' },
            { type: 'oauth', provider: 'google', url: '/login/google' },
            { type: 'email-otp' }
          ]
        })
      }
      requests.push({
        path: url.pathname,
        credentials: init?.credentials,
        body: JSON.parse(String(init?.body))
      })
      return url.pathname === '/auth/email-otp/send-verification-otp'
        ? Response.json({ success: true })
        : Response.json({ message: 'Invalid OTP' }, { status: 400 })
    }
  )
  document.cookie = 'allmaps.last_login.api.example.org=email-otp; Path=/'
  context.after(() => {
    document.cookie = 'allmaps.last_login.api.example.org=; Max-Age=0; Path=/'
  })
  component = mount(LoginDialog, {
    target: document.body,
    props: { open: true, apiBaseUrl }
  })
  await settle()
  assert.equal(document.querySelector('input[name="email"]'), null)
  assert.deepEqual(
    [...document.querySelectorAll('a')].map((link) => link.textContent?.trim()),
    ['Continue with GitHub', 'Continue with Google']
  )
  const emailButton = [...document.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Continue with email')
  )
  assert.ok(emailButton)
  assert.match(emailButton.textContent ?? '', /Last used/)
  emailButton.click()
  await settle()
  const emailInput = document.querySelector('input[name="email"]')
  assert.ok(emailInput)
  assert.equal(document.activeElement, emailInput)
  assert.equal(document.querySelector('a'), null)
  assert.deepEqual(requests, [])
  await act('Back to login methods', 'press')
  const focusedButton = document.activeElement
  assert.ok(focusedButton instanceof HTMLButtonElement)
  assert.match(focusedButton.textContent ?? '', /Continue with email/)
  assert.equal(document.querySelector('input[name="email"]'), null)
  focusedButton.click()
  await settle()
  await act('Email address', 'setValue', ['reader@example.org'])
  await act('Send sign-in code', 'press')
  await act('Verification code', 'setValue', ['123456'])
  await act('Sign in', 'press')
  assert.deepEqual(requests, [
    {
      path: '/auth/email-otp/send-verification-otp',
      credentials: 'include',
      body: { email: 'reader@example.org', type: 'sign-in' }
    },
    {
      path: '/auth/sign-in/email-otp',
      credentials: 'include',
      body: { email: 'reader@example.org', otp: '123456' }
    }
  ])
})

test('the login menu keeps an email code through a background session refresh', async () => {
  const session = new SvelteMap([['pending', true]])
  const verified: Array<[string, string]> = []
  component = mount(LoginMenu, {
    target: document.body,
    props: {
      get sessionPending() {
        return session.get('pending')
      },
      signInProviders: [],
      emailSignIn: {
        async sendCode() {},
        async verifyCode(email, otp) {
          verified.push([email, otp])
        }
      },
      onSignOut() {}
    }
  })

  await settle()
  assert.equal(document.querySelector('button[aria-label="Log in"]'), null)
  session.set('pending', false)
  await settle()

  const trigger = document.querySelector<HTMLButtonElement>(
    'button[aria-label="Log in"]'
  )
  assert.ok(trigger)
  trigger.click()
  await settle()
  await act('Continue with email', 'press')
  await act('Email address', 'setValue', ['reader@example.org'])
  await act('Send sign-in code', 'press')
  await act('Verification code', 'setValue', ['123'])
  const input = codeInput()

  session.set('pending', true)
  await settle()
  assert.equal(codeInput(), input)
  assert.equal(input.value, '123')
  session.set('pending', false)
  await settle()
  assert.equal(codeInput(), input)

  await act('Verification code', 'setValue', ['123456'])
  await act('Sign in', 'press')
  assert.deepEqual(verified, [['reader@example.org', '123456']])
})

test('an agent can send and submit a code through the real named controls', async () => {
  const sent: string[] = []
  const verified: Array<[string, string]> = []
  component = mount(EmailSignIn, {
    target: document.body,
    props: {
      actions: {
        async sendCode(email) {
          sent.push(email)
        },
        async verifyCode(email, otp) {
          verified.push([email, otp])
        }
      }
    }
  })
  await settle()
  await act('Send sign-in code', 'press')
  assert.deepEqual(sent, [])
  await act('Email address', 'setValue', ['Reader@Example.org'])
  await act('Send sign-in code', 'press')
  assert.deepEqual(sent, ['reader@example.org'])
  const controls = agent
    .snapshot()
    .filter((entry) => !entry.offPage && entry.component !== 'more')
  for (const control of controls)
    assert.ok(control.label, `${control.component} is unnamed`)
  for (const name of ['Verification code', 'Sign in', 'Use another email']) {
    assert.ok(
      controls.some((control) => control.label === name),
      `Missing ${name}`
    )
  }
  assert.equal(document.activeElement, codeInput())
  assert.equal(codeInput().autocomplete, 'one-time-code')
  assert.equal(
    document.querySelectorAll('[data-slot="otp-input-slot"]').length,
    6
  )
  await act('Verification code', 'setValue', ['123'])
  await act('Sign in', 'press')
  assert.deepEqual(verified, [])
  codeInput().select()
  const paste = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(paste, 'clipboardData', {
    value: { getData: () => '123-456' }
  })
  codeInput().dispatchEvent(paste)
  await settle()
  assert.equal(codeInput().value, '123456')
  assert.ok(
    !JSON.stringify(agent.snapshot()).includes('123456'),
    'OTP values must remain secret'
  )
  await act('Sign in', 'press')
  assert.deepEqual(verified, [['reader@example.org', '123456']])
})

test('server rejection is associated with the code and editing clears it', async () => {
  component = mount(EmailSignIn, {
    target: document.body,
    props: {
      actions: {
        async sendCode() {},
        async verifyCode() {
          throw new Error('That code has expired.')
        }
      }
    }
  })
  await settle()
  await act('Email address', 'setValue', ['reader@example.org'])
  await act('Send sign-in code', 'press')
  await act('Verification code', 'setValue', ['123456'])
  await act('Sign in', 'press')
  assert.equal(codeInput().getAttribute('aria-invalid'), 'true')
  const describedBy =
    codeInput().getAttribute('aria-describedby')?.split(' ') ?? []
  assert.ok(
    describedBy.some((id) =>
      document
        .getElementById(id)
        ?.textContent?.includes('That code has expired.')
    )
  )
  await act('Verification code', 'setValue', ['654321'])
  assert.notEqual(codeInput().getAttribute('aria-invalid'), 'true')
})

test('switching email resets the code step and duplicate sends stay blocked', async () => {
  const sent: string[] = []
  component = mount(EmailSignIn, {
    target: document.body,
    props: {
      actions: {
        async sendCode(email) {
          sent.push(email)
        },
        async verifyCode() {}
      }
    }
  })
  await settle()
  await act('Email address', 'setValue', ['first@example.org'])
  await act('Send sign-in code', 'press')
  const resend = [...document.querySelectorAll('button')].find((button) =>
    /Resend in/.test(button.textContent ?? '')
  )
  assert.ok(resend?.disabled)
  resend.click()
  assert.equal(sent.length, 1)
  await act('Use another email', 'press')
  assert.equal(document.querySelector('input[name="otp"]'), null)
  assert.equal(
    document.activeElement,
    document.querySelector('input[name="email"]')
  )
  await act('Email address', 'setValue', ['second@example.org'])
  await act('Send sign-in code', 'press')
  assert.deepEqual(sent, ['first@example.org', 'second@example.org'])
  assert.equal(codeInput().value, '')
})
