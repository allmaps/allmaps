import { signInCodeTemplate, signInCodeTestHtml } from './generated.ts'

export type SignInCodeParameters = {
  otp: string
  expiresInMinutes: number
  bannerText?: string
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[character]!
  )
}

export function signInCodeEmail({
  otp,
  expiresInMinutes,
  bannerText = ''
}: SignInCodeParameters) {
  const subject = 'Your Allmaps sign-in code'
  const values: Record<string, string> = {
    otp,
    expiresInMinutes: String(expiresInMinutes),
    subject: bannerText ? `[${bannerText}] ${subject}` : subject,
    bannerText
  }
  function render(template: string, html = false) {
    return template.replace(/{{(\w+)}}/g, (_, name: string) => {
      if (!Object.hasOwn(values, name)) throw new Error(`Unknown email variable: ${name}`)
      return html ? escapeHtml(values[name]) : values[name]
    })
  }
  return {
    subject: values.subject,
    html: render(
      bannerText ? signInCodeTestHtml : signInCodeTemplate.html,
      true
    ),
    text: render(
      bannerText
        ? `{{bannerText}}\n\n${signInCodeTemplate.text}`
        : signInCodeTemplate.text
    )
  }
}
