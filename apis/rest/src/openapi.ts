const sessionSecurity: Record<string, string[]>[] = [
  { sessionCookie: [] },
  { bearerAuth: [] }
]

export const adminDetail = {
  description: 'Allmaps admins only.',
  security: sessionSecurity,
  'x-badges': [{ name: 'Allmaps admin only', color: '#fd0' }]
}

export const authenticatedDetail = {
  description:
    'Authenticated users only. This route operates on the current user and their own resources.',
  security: sessionSecurity,
  'x-badges': [{ name: 'Authenticated', color: '#df0' }]
}

export const iiifImportDetail = {
  description:
    'Admins and collaborators only. Returns HTTP 202 after the queue accepts the resources.',
  security: sessionSecurity,
  'x-badges': [{ name: 'IIIF import', color: '#df0' }]
}

export const organizationOwnerDetail = {
  description:
    'Owners of this organization, collaborators, and Allmaps admins. Only admins change plans or create/delete organizations. Only admins and collaborators manage owners, slugs, domains, and collection display.',
  security: sessionSecurity,
  'x-badges': [{ name: 'Organization management', color: '#df0' }]
}
