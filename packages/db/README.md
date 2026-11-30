# @allmaps/db

## CLI login deployment

Apply the `20261130205149_cli-login` migration before deploying the updated
APIs. It adds `device_codes` for short-lived login requests and a nullable
`sessions.cli_expires_at` to cap CLI sessions at 30 days. Existing browser
sessions keep their current expiry behavior. Migration generation does not
apply these changes to a database.

Deploy the Console approval page at `/cli/login`, and set
`BETTER_AUTH_DEVICE_VERIFICATION_URL` on the API to its full URL. The shared
`.env.production`, `.env.dev`, and `.env.localhost` files include this setting;
ensure the URL matches the deployed Console. Without it, device authorization
endpoints are disabled. The localhost Console port is defined in `ports.json`.

GitHub credentials remain optional for local PGlite development. An existing
signed-in browser session can approve CLI login without a GitHub provider.
Console's shared login dialog offers the providers advertised by the API and
returns the user to the CLI approval page with their terminal code.

The CLI uses Better Auth's device authorization and bearer plugins. Only the
`allmaps-cli` client is accepted. Approval requires a signed-in, non-anonymous,
unbanned browser session and an explicit approve or deny action. A successful
exchange consumes the request and creates a separate session, so CLI logout
does not sign out the browser. Existing API authorization rules still apply.

Login requests expire after five minutes; expired, abandoned requests are
removed when another login starts. CLI sessions use the existing
seven-day rolling session policy with a server-enforced 30-day maximum since
approval. Session tokens stay in the OS credential store; they are not placed
in browser URLs or printed by the CLI. Auth database queries must not log SQL
values, because those include credentials.

Credential endpoints require browser cookie authentication: `/auth/list-sessions`,
`/auth/admin/list-user-sessions`, `/auth/admin/impersonate-user`,
`/auth/get-access-token`, and `/auth/refresh-token`. Bearer requests are rejected,
and signed cookies from CLI sessions are rejected using an authoritative database
lookup. These restrictions remain active when device login is disabled, so an
existing CLI session cannot obtain another session or a GitHub credential that
outlives its own expiry or logout.
