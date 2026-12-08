# Allmaps emails

Email OTP is sent by the REST Worker through Cloudflare Email Sending. Better
Auth generates six-digit codes, stores their hashes and accepts them once for
ten minutes. Five incorrect guesses lock the code. A database reservation limits
sends to one per mailbox per minute across Worker instances; Better Auth also
applies its IP rate limits, using Cloudflare’s `CF-Connecting-IP` header in the
REST Worker. Delivery failures return a generic 503 response without logging the
code or recipient. The reservation uses the existing verifications table.
No database migration is required.

## Preview locally

From the repository root:

```sh
pnpm emails:preview sign-in-code
```

This compiles MJML, renders the production template with fictitious data and opens
an HTML file in the browser. It neither starts a server nor sends an email.
For a terminal-only environment:

```sh
pnpm emails:preview sign-in-code --no-open
```

To preview the subject prefix and banner used for test environments:

```sh
pnpm emails:preview sign-in-code --environment=develop
pnpm emails:preview sign-in-code --environment=localhost
```

`EMAIL_OTP_BANNER_TEXT` sets the banner and subject prefix for a Worker. The
Develop configuration sets it to `Develop`. Use `Localhost` in the local Worker
environment and set a label on any PR preview that sends OTP. Leave it unset
for emails without a banner or subject prefix, as in production.

HTML and plain text are written to `apis/rest/.email-previews/` (gitignored).
Inspect the subject in the command output and the plain text beside the HTML.
Browser previews do not reproduce every email client's rendering; check a real
test delivery in the email clients you support before release.

## Edit templates

- `sign-in-code/template.mjml`: message layout and HTML content.
- `sign-in-code/text.txt`: plain text alternative.
- `shared/`: shared head, typography and branding.
- `../src/emails/render.ts`: subject, typed variables and HTML escaping.

Use the `{{otp}}`, `{{expiresInMinutes}}`, `{{subject}}` and `{{bannerText}}`
placeholders. Unknown variables fail rendering.

Run `pnpm emails:build` after editing and include the resulting
`src/emails/generated.ts` in the change. This generated module lets the Worker
send emails without bundling MJML or accessing the filesystem. The REST build and
Wrangler's custom build also compile templates automatically.

Check that the committed output matches the source:

```sh
pnpm --filter @allmaps/api-rest exec node scripts/emails.ts build --check
```

## Cloudflare setup before deployment

1. In the intended Cloudflare account, open **Compute > Email Service > Email
   Sending > Onboard Domain** and configure the sending domain with its DNS
   authentication records. Workers Paid is required for arbitrary recipients.
2. The REST Worker's production and `dev` Wrangler environments bind `EMAIL` and
   restrict the sender to `noreply@allmaps.org`. If you change that address, update
   both `EMAIL_FROM` and `allowed_sender_addresses` in both environments.
3. Set `EMAIL_OTP_ENABLED=true` only on Workers where OTP should be available.
   OTP defaults to admin-only. Requesting or redeeming a code requires an
   existing account with the site-wide `admin` role in that environment's
   database. Keep `EMAIL_OTP_ADMIN_ONLY=true` on Develop and PR previews.

The native binding uses Cloudflare’s account configuration and needs no separate
email API token in application code. Leave the production opt-in unset until
the Develop sign-in test is complete. A public rollout also sets
`EMAIL_OTP_ADMIN_ONLY=false` in that environment.

The `send_email` bindings intentionally omit `remote: true`: Wrangler local
execution simulates delivery rather than mailing real users. The Node/PGlite API
runner has no Cloudflare email binding and does not advertise OTP; use the local
Worker simulator for delivery integration, or the isolated API tests for the OTP
flow. Set `EMAIL_OTP_ENABLED=true` in the local Worker environment to test OTP
with simulated delivery. Set `EMAIL_OTP_ADMIN_ONLY=false` there to test signup.

Last Login Method stores a browser hint, scoped to the auth hostname so develop
and production do not overwrite one another. The installed Better Auth version
needs an explicit resolver for Email OTP. The hint does not determine account
identity; email verification and the existing OAuth linking policy do.

Only OTP sign-in is enabled. Password reset, email changes and passkeys are outside
this change. No domain configuration, deployment or real mail sending is performed
by the preview command.
