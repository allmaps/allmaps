import { expect, it } from 'vitest'
import { signInCodeEmail } from '../../../apis/rest/src/emails/render.ts'

it('renders the shared layout and escapes dynamic email content', () => {
  const message = signInCodeEmail({ otp: '<script>&"', expiresInMinutes: 10 })
  expect(message.html).toMatch(/<span\b[^>]*>&lt;script&gt;&amp;&quot;<\/span>/)
  expect(message.html).not.toContain('<script>')
  expect(message.html).not.toContain('{{')
  expect(message.html).not.toContain('mj-include denied')
  expect(message.text).toContain('expires in 10 minutes')
})
