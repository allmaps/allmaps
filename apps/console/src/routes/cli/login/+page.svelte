<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import { Input } from '@allmaps/ui/input'
  import { LoginDialog } from '@allmaps/ui/auth'
  import WarningCircleIcon from 'phosphor-svelte/lib/WarningCircleIcon'
  import { enhance } from '$app/forms'
  import type { PageProps } from './$types.js'

  let { data, form }: PageProps = $props()
  let loginOpen = $state(false)
  let loginButton = $state<HTMLButtonElement | HTMLAnchorElement | null>(null)
  let submitting = $state(false)
  const problem = $derived(form?.problem ?? data.problem)
  const heading = $derived(
    form?.completed
      ? form.approved
        ? 'CLI login approved'
        : 'CLI login denied'
      : 'Sign in to Allmaps CLI'
  )

  function formatCode(code: string) {
    return code.replace(/^([a-z0-9]{4})([a-z0-9]{1,4})$/i, '$1-$2')
  }

  let enteredCode = $derived(formatCode(data.userCode))
</script>

<svelte:head><title>{heading}</title></svelte:head>

<main
  class="flex min-h-full items-center justify-center px-4 py-4 font-sans sm:py-8"
>
  <section
    aria-labelledby="cli-login-title"
    class="w-full max-w-md rounded-xl border border-gray-200 bg-white p-5 text-black shadow-sm sm:p-8"
  >
    <h1 id="cli-login-title" class="text-xl font-semibold sm:text-2xl">
      {heading}
    </h1>
    {#if form?.completed}
      <p class="mt-2 text-gray-700">
        You can close this page and return to your terminal.
      </p>
    {:else if !data.user}
      <p class="mt-2 text-gray-700">
        Sign in to review the code from your terminal.
      </p>
      <Button
        variant="primary"
        class="mt-6 w-full text-black"
        bind:ref={loginButton}
        onclick={() => (loginOpen = true)}>Sign in to Allmaps</Button
      >
      <LoginDialog
        bind:open={loginOpen}
        apiBaseUrl={data.env.PUBLIC_REST_BASE_URL}
        returnFocus={loginButton}
      />
    {:else}
      <p
        class="mt-1 mb-5 border-b border-gray-200 pb-5 text-sm wrap-anywhere text-gray-700"
      >
        Signed in as <strong class="font-medium text-black"
          >{data.user.name || data.user.email}</strong
        >
      </p>
      {#if data.userCode && !problem}
        <p>Check that this code matches the one in your terminal.</p>
        <p
          class="mt-3 mb-5 rounded-lg bg-gray-100 py-4 text-center font-mono text-2xl tracking-widest"
        >
          {formatCode(data.userCode)}
        </p>
        <p class="text-sm text-gray-800">
          Approving lets the CLI access your Allmaps account. Only approve if
          you started this login.
        </p>
        <p class="mt-2 text-sm text-gray-700">
          The login expires after seven days without use. You will need to
          approve again within 30 days.
        </p>
        <form
          method="POST"
          class="mt-6 grid gap-2"
          use:enhance={() => {
            submitting = true
            return async ({ update }) => {
              await update()
              submitting = false
            }
          }}
        >
          <input type="hidden" name="userCode" value={data.userCode} />
          <Button
            variant="primary"
            class="text-black"
            type="submit"
            name="decision"
            value="approve"
            data-agent-confirm="Grants the CLI access to your Allmaps account."
            disabled={submitting}>Approve login</Button
          >
          <Button
            type="submit"
            name="decision"
            value="deny"
            disabled={submitting}>Deny</Button
          >
        </form>
      {:else}
        <form method="GET">
          <label
            for="user-code"
            class="mb-2 block text-sm font-medium sm:text-base"
            >Enter the code from your terminal</label
          >
          <Input
            id="user-code"
            name="user_code"
            class="h-14 border-gray-600 text-center font-mono text-2xl tracking-widest uppercase placeholder:text-gray-700 focus-visible:border-pink-700"
            placeholder="ABCD-EFGH"
            autocomplete="off"
            data-agent-secret=""
            autocapitalize="characters"
            spellcheck={false}
            aria-describedby={problem ? 'code-problem' : undefined}
            bind:value={
              () => enteredCode, (value) => (enteredCode = formatCode(value))
            }
            required
            maxlength={9}
          />
          {#if problem}
            <p
              id="code-problem"
              role="alert"
              class="mt-3 flex items-start gap-2 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-700"
            >
              <WarningCircleIcon
                size={20}
                class="shrink-0"
                aria-hidden="true"
              />
              {problem}
            </p>
          {/if}
          <Button variant="primary" type="submit" class="mt-5 w-full text-black"
            >Continue</Button
          >
        </form>
      {/if}
    {/if}
  </section>
</main>
