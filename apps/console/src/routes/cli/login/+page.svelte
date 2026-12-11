<script lang="ts">
  import { LoginDialog } from '@allmaps/ui/auth'
  import { enhance } from '$app/forms'
  import type { PageProps } from './$types.js'

  let { data, form }: PageProps = $props()
  let loginOpen = $state(false)
  let loginButton = $state<HTMLButtonElement>()
  let submitting = $state(false)
  const problem = $derived(form?.problem ?? data.problem)
  const displayCode = $derived(
    data.userCode
      ? `${data.userCode.slice(0, 4)}-${data.userCode.slice(4)}`
      : ''
  )
</script>

<svelte:head><title>Sign in to Allmaps CLI</title></svelte:head>

<div class="mx-auto max-w-lg px-6 py-16 font-sans">
  {#if form?.completed}
    <h1 class="text-2xl font-semibold">
      {form.approved ? 'CLI login approved' : 'CLI login denied'}
    </h1>
    <p class="mt-4 text-gray-600">
      You can close this page and return to your terminal.
    </p>
  {:else if !data.user}
    <h1 class="text-2xl font-semibold">Sign in to Allmaps CLI</h1>
    <p class="mt-4">Log in to review the code from your terminal.</p>
    <button
      class="mt-6 rounded bg-blue-600 px-5 py-3 text-white"
      bind:this={loginButton}
      onclick={() => (loginOpen = true)}>Log in to Allmaps</button
    >
    <LoginDialog
      bind:open={loginOpen}
      apiBaseUrl={data.env.PUBLIC_REST_BASE_URL}
      returnFocus={loginButton}
    />
  {:else}
    <h1 class="text-2xl font-semibold">Sign in to Allmaps CLI</h1>
    <p class="mt-4 text-gray-600">
      Signed in as <strong class="text-black"
        >{data.user.name || data.user.email}</strong
      >.
    </p>
    {#if data.userCode && !problem}
      <p class="mt-6">Check that this code matches the one in your terminal:</p>
      <p
        class="my-6 rounded-lg bg-gray-100 p-5 text-center font-mono text-3xl tracking-widest"
      >
        {displayCode}
      </p>
      <p class="text-gray-600">
        Approving gives this CLI access to Allmaps as your account. Only approve
        if you started this login.
      </p>
      <p class="mt-3 text-sm text-gray-600">
        The login expires after seven days without use. You will need to approve
        again within 30 days.
      </p>
      <form
        method="POST"
        class="mt-8 flex gap-3"
        use:enhance={() => {
          submitting = true
          return async ({ update }) => {
            await update()
            submitting = false
          }
        }}
      >
        <input type="hidden" name="userCode" value={data.userCode} />
        <button
          class="rounded bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          name="decision"
          value="approve"
          disabled={submitting}>Approve login</button
        >
        <button
          class="rounded border border-gray-300 px-5 py-3 hover:bg-gray-100 disabled:opacity-50"
          name="decision"
          value="deny"
          disabled={submitting}>Deny</button
        >
      </form>
    {:else}
      {#if problem}<p role="alert" class="mt-6 text-red-700">{problem}</p>{/if}
      <form method="GET" class="mt-6 space-y-3">
        <label for="user-code" class="block"
          >Enter the code from your terminal</label
        >
        <input
          id="user-code"
          name="user_code"
          class="w-full rounded border border-gray-300 px-4 py-3 font-mono uppercase"
          placeholder="ABCD-EFGH"
          autocomplete="off"
          required
          maxlength="9"
        />
        <button
          class="rounded bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700"
          >Continue</button
        >
      </form>
    {/if}
  {/if}
</div>
