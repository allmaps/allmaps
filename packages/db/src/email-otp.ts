import { lte } from 'drizzle-orm'
import type { Db } from './db.js'
import { verifications } from './schema/auth.js'

const mailboxCooldownMs = 60_000

/** One send per mailbox per minute, shared by every Worker instance. */
export async function reserveEmailOtpSend(db: Db, email: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(email)
  )
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
  const id = `email-otp-send:${hash}`
  const now = new Date()
  const expiresAt = new Date(now.getTime() + mailboxCooldownMs)
  // The existing primary key makes reservation atomic; no schema migration.
  const reserved = await db
    .insert(verifications)
    .values({
      id,
      identifier: id,
      value: 'send-cooldown',
      expiresAt
    })
    .onConflictDoUpdate({
      target: verifications.id,
      set: { expiresAt, updatedAt: now },
      setWhere: lte(verifications.expiresAt, now)
    })
    .returning()
  return reserved.length === 1
}
