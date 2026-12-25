import { expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { updateUserForm } from '../src/routes/users/users.remote.js'
import {
  createOrganizationForm,
  updateOrganizationForm
} from '../src/routes/organizations/organizations.remote.js'
import { restFetch } from '../src/lib/server/rest.js'

const fields = vi.hoisted(() => ({
  userId: '0123456789abcdef',
  organizationId: '1234567890abcdef',
  name: 'Alice',
  email: 'alice@example.org',
  slug: 'alice',
  logo: '',
  homepage: '',
  location: '',
  returnTo: ''
}))

vi.mock('$app/server', () => ({
  form: (schema: z.ZodType, handler: (input: unknown) => unknown) => ({
    submit: () => handler(schema.parse(fields))
  }),
  command: vi.fn(),
  query: vi.fn()
}))
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }))
vi.mock('../src/lib/server/rest.js', () => ({ restFetch: vi.fn() }))

it.each([
  [
    updateUserForm,
    '/users?sort=role&dir=desc&q=A%26B+Library&organization=with&role=admin&page=3'
  ],
  [createOrganizationForm, '/organizations?plan=contributor&page=2'],
  [updateOrganizationForm, '/'],
  [updateOrganizationForm, '/organizations?sort=name&q=Library&page=4'],
  [updateOrganizationForm, '/domains?kind=manifest&link=linked&page=3']
] as const)(
  'returns to the same directory after saving (%s, %s)',
  async (form, href) => {
    fields.returnTo = href
    await expect(form.submit()).rejects.toMatchObject({
      status: 303,
      location: href
    })
    expect(vi.mocked(restFetch).mock.lastCall?.[1]?.json).not.toHaveProperty(
      'returnTo'
    )
  }
)

it.each([
  [updateUserForm, '/users'],
  [createOrganizationForm, '/organizations'],
  [updateOrganizationForm, '/organizations']
] as const)(
  'falls back to the local directory (%s, %s)',
  async (form, path) => {
    for (const target of ['', 'https://other.example/users', '/users/other']) {
      fields.returnTo = target
      await expect(form.submit()).rejects.toMatchObject({
        status: 303,
        location: path
      })
    }
  }
)
