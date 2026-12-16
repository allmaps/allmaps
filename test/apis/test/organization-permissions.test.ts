import { expect, it } from 'vitest'
import { createTestContext } from './helpers/context.ts'

async function setup() {
  const context = await createTestContext({ seed: 'demo' })
  const origin = context.env.PUBLIC_REST_BASE_URL
  const request = (path: string, init?: RequestInit) =>
    context.rest.handle(new Request(`${origin}${path}`, init))
  const login = async (slug: string) => {
    const response = await request(`/__dev/login/${slug}`, { method: 'POST' })
    expect(response.status).toBe(200)
    return {
      Origin: origin,
      Cookie: response.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .join('; '),
      'Content-Type': 'application/json'
    }
  }
  return { context, request, login }
}

it('links one domain without replacing others and rolls back conflicting creation', async () => {
  const { context, request, login } = await setup()
  try {
    const headers = await login('local-admin')
    const post = (path: string, body: unknown) =>
      request(path, { method: 'POST', headers, body: JSON.stringify(body) })
    const create = (slug: string, domains: string[]) =>
      post('/organizations', { name: slug, slug, domains, plan: null })
    const first = await create('first-library', ['first.example'])
    expect(first.status).toBe(200)
    const organization = await first.json()
    const path = new URL(organization.id).pathname
    const domain = 'maps.example'
    const linked = await post(path + '/domains', { domain })
    expect(linked.status).toBe(200)
    expect((await linked.json()).domains.sort()).toEqual([
      'first.example',
      domain
    ])
    expect((await post(path + '/domains', { domain })).status).toBe(409)
    const [existing] = context.seedCatalog!.organizations
    expect(
      (await post(`/organizations/${existing.id}/domains`, { domain })).status
    ).toBe(409)
    expect(
      (await create('second-library', ['free.example', domain])).status
    ).toBe(409)
    const second = await create('second-library', ['free.example'])
    expect(second.status).toBe(200)
    expect((await second.json()).domains).toEqual(['free.example'])
    expect((await create('second-library', [])).status).toBe(409)
    const lookup = await request('/organizations?domain=' + domain, { headers })
    expect(await lookup.json()).toMatchObject([{ id: organization.id }])
  } finally {
    await context.close()
  }
})

it('enforces organization ownership for imports and limits bypasses through Better Auth', async () => {
  const { context, request, login } = await setup()
  try {
    const catalog = context.seedCatalog!
    const [memberOrganization, ownedOrganization] = catalog.organizations
    const owner = catalog.users.find(({ slug }) => slug === 'local-member')!
    const ownerHeaders = await login(owner.slug)
    const adminHeaders = await login('local-admin')
    const owned = `/organizations/${ownedOrganization.id}`
    const member = `/organizations/${memberOrganization.id}`
    const permissions = await request(`${owned}/permissions`, {
      headers: ownerHeaders
    })
    expect(permissions.status).toBe(200)
    expect(await permissions.json()).toMatchObject({
      canUpdate: true,
      canManageMembers: true,
      canChangeDomains: false
    })

    const requestImport = (organization: string) =>
      request(`${organization}/manifests`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ url: 'https://outside-org.example/manifest' })
      })
    const otherOrganizationImport = await requestImport(member)
    expect(otherOrganizationImport.status).toBe(403)
    expect(await otherOrganizationImport.json()).toMatchObject({
      error: 'Forbidden'
    })
    const withoutPlan = await requestImport(owned)
    expect(withoutPlan.status).toBe(403)
    expect(await withoutPlan.json()).toMatchObject({ error: 'Forbidden' })
    const setPlan = await request(owned, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ plan: 'contributor' })
    })
    expect(setPlan.status).toBe(200)
    const foreignDomainImport = await requestImport(owned)
    expect(foreignDomainImport.status).toBe(403)
    expect(await foreignDomainImport.json()).toMatchObject({
      error: 'Domain not allowed: outside-org.example'
    })

    const directChange = await request('/auth/organization/update', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        organizationId: ownedOrganization.id,
        data: { name: 'Bypass' }
      })
    })
    expect(directChange.status).toBe(404)

    const deleteOwner = await request('/auth/admin/remove-user', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ userId: owner.id })
    })
    expect(deleteOwner.status).toBe(403)
  } finally {
    await context.close()
  }
})
