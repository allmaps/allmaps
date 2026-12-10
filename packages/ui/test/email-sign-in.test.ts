import assert from 'node:assert/strict'
import test from 'node:test'
import { render } from 'svelte/server'
import { svelteLoader } from './helpers/svelte-loader.ts'

const { default: EmailSignIn } =
  await import('../src/lib/auth/EmailSignIn.svelte')
const { default: LoginDialog } =
  await import('../src/lib/auth/LoginDialog.svelte')
const { default: LoginMenu } = await import('../src/lib/auth/LoginMenu.svelte')
svelteLoader.deregister()
const actions = { async sendCode() {}, async verifyCode() {} }

test('the code step renders six slots backed by a single native form input', () => {
  const html = render(EmailSignIn, { props: { actions, codeSent: true } }).body
  assert.equal(html.match(/data-slot="otp-input-slot"/g)?.length, 6)
  assert.equal(html.match(/<input\b/g)?.length, 1)
  assert.match(html, /name="otp"/)
  assert.match(html, /autocomplete="one-time-code"/)
  assert.match(html, /inputmode="numeric"/)
  assert.match(html, /Verification code/)
})

test('the latest login dialog includes OTP and remembers the last email login', () => {
  const html = render(LoginDialog, {
    props: {
      open: true,
      signInProviders: [],
      emailSignIn: actions,
      lastLoginMethod: 'email-otp'
    }
  }).body
  assert.match(html, /Log in to Allmaps/)
  assert.match(html, /Continue with email/)
  assert.doesNotMatch(html, /name="email"|Send sign-in code/)
  assert.match(html, /Last used/)
  assert.doesNotMatch(html, /No login methods are available/)
})

test('email-only login still exposes the shared login trigger', () => {
  const html = render(LoginMenu, {
    props: {
      signInProviders: [],
      emailSignIn: actions,
      onSignOut() {}
    }
  }).body
  assert.match(html, /aria-haspopup="dialog"/)
})
