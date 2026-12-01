import { defineRelationsPart, sql } from 'drizzle-orm'
import {
  pgTable,
  text,
  timestamp,
  integer,
  boolean,
  jsonb,
  index,
  check,
  uniqueIndex
} from 'drizzle-orm/pg-core'

export type OrganizationLocation = {
  type: 'Point'
  coordinates: [number, number]
}

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    isAnonymous: boolean('is_anonymous').default(false),
    role: text('role'),
    banned: boolean('banned').default(false),
    banReason: text('ban_reason'),
    banExpires: timestamp('ban_expires'),
    slug: text('slug')
  },
  (table) => [
    index('users_created_at_id_idx')
      .on(table.createdAt, table.id)
      .where(sql`${table.isAnonymous} = false`),
    uniqueIndex('users_slug_uidx')
      .on(table.slug)
      .where(sql`${table.slug} IS NOT NULL`),
    check(
      'users_slug_format',
      sql`${table.slug} IS NULL OR ${table.slug} ~ '^[a-z](?:[a-z0-9-]*[a-z0-9])?$'`
    )
  ]
)

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    impersonatedBy: text('impersonated_by'),
    activeOrganizationId: text('active_organization_id'),
    cliExpiresAt: timestamp('cli_expires_at')
  },
  (table) => [
    index('sessions_userId_idx').on(table.userId),
    check(
      'sessions_cli_expiry',
      sql`${table.cliExpiresAt} IS NULL OR ${table.expiresAt} <= ${table.cliExpiresAt}`
    )
  ]
)

export const deviceCodes = pgTable(
  'device_codes',
  {
    id: text('id').primaryKey(),
    deviceCode: text('device_code').notNull().unique(),
    userCode: text('user_code').notNull().unique(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at').notNull(),
    status: text('status').notNull(),
    lastPolledAt: timestamp('last_polled_at'),
    pollingInterval: integer('polling_interval'),
    clientId: text('client_id'),
    scope: text('scope')
  },
  (table) => [index('device_codes_expires_at_idx').on(table.expiresAt)]
)

export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  (table) => [index('accounts_userId_idx').on(table.userId)]
)

export const verifications = pgTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  (table) => [index('verifications_identifier_idx').on(table.identifier)]
)

export const MAX_ORGANIZATION_NAME_LENGTH = 255

export const organizations = pgTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    logo: text('logo'),
    createdAt: timestamp('created_at').notNull(),
    metadata: text('metadata'),
    homepage: text('homepage'),
    plan: text('plan'),
    displayCollections: boolean('display_collections').default(false).notNull(),
    location: jsonb('location').$type<OrganizationLocation>()
  },
  (table) => [
    check(
      'organizations_name_length',
      sql`char_length(${table.name}) <= ${MAX_ORGANIZATION_NAME_LENGTH}`.inlineParams()
    ),
    index('organizations_name_id_idx').on(table.name, table.id),
    uniqueIndex('organizations_slug_uidx').on(table.slug),
    check(
      'organizations_slug_format',
      sql`${table.slug} ~ '^[a-z](?:[a-z0-9-]*[a-z0-9])?$'`
    )
  ]
)

export const members = pgTable(
  'members',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').default('member').notNull(),
    createdAt: timestamp('created_at').notNull()
  },
  (table) => [
    index('members_organizationId_idx').on(table.organizationId),
    index('members_userId_idx').on(table.userId)
  ]
)

export const invitations = pgTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role'),
    status: text('status').default('pending').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    inviterId: text('inviter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
  },
  (table) => [
    index('invitations_organizationId_idx').on(table.organizationId),
    index('invitations_email_idx').on(table.email)
  ]
)

export const authRelations = defineRelationsPart(
  { users, sessions, accounts, organizations, members, invitations },
  (r) => ({
    users: {
      sessions: r.many.sessions({
        from: r.users.id,
        to: r.sessions.userId
      }),
      accounts: r.many.accounts({
        from: r.users.id,
        to: r.accounts.userId
      }),
      members: r.many.members({
        from: r.users.id,
        to: r.members.userId
      }),
      invitations: r.many.invitations({
        from: r.users.id,
        to: r.invitations.inviterId
      })
    },
    sessions: {
      user: r.one.users({
        from: r.sessions.userId,
        to: r.users.id
      })
    },
    accounts: {
      user: r.one.users({
        from: r.accounts.userId,
        to: r.users.id
      })
    },
    organizations: {
      members: r.many.members({
        from: r.organizations.id,
        to: r.members.organizationId
      }),
      invitations: r.many.invitations({
        from: r.organizations.id,
        to: r.invitations.organizationId
      })
    },
    members: {
      organization: r.one.organizations({
        from: r.members.organizationId,
        to: r.organizations.id
      }),
      user: r.one.users({
        from: r.members.userId,
        to: r.users.id
      })
    },
    invitations: {
      organization: r.one.organizations({
        from: r.invitations.organizationId,
        to: r.organizations.id
      }),
      user: r.one.users({
        from: r.invitations.inviterId,
        to: r.users.id
      })
    }
  })
)
