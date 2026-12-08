<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte'
  import { Field, FieldLabel, FieldError } from '@ui-sdk/svelte/field'
  import { Input, createInputController } from '@ui-sdk/svelte/input'
  import { OTPInput, createOTPInputController } from '../otp-input.js'
  import Button from '../components/ui/button/button.svelte'
  import type { EmailSignInActions } from './types.js'

  type Props = {
    actions: EmailSignInActions
    codeSent?: boolean
  }

  let { actions, codeSent = $bindable(false) }: Props = $props()
  let email = $state('')
  let otp = $state('')
  let pending = $state(false)
  let error = $state('')
  let secondsUntilResend = $state(0)
  let destroyed = false
  const emailController = createInputController()
  const codeController = createOTPInputController()

  onMount(() => {
    if (!codeSent) emailController.focus()
  })

  onDestroy(() => {
    destroyed = true
  })

  $effect(() => {
    if (secondsUntilResend === 0) return
    const timer = setTimeout(() => {
      secondsUntilResend -= 1
    }, 1000)
    return () => clearTimeout(timer)
  })

  $effect(() => {
    if (codeSent && !pending) void tick().then(() => codeController.focus())
  })

  async function sendCode() {
    if (pending || secondsUntilResend > 0) return
    pending = true
    error = ''
    email = email.trim().toLowerCase()
    try {
      await actions.sendCode(email)
      if (destroyed) return
      codeSent = true
      otp = ''
      secondsUntilResend = 60
    } catch (cause) {
      error =
        cause instanceof Error ? cause.message : 'Could not send your code.'
    } finally {
      pending = false
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (pending) return
    if (!codeSent) return sendCode()
    if (!/^\d{6}$/.test(otp)) return
    pending = true
    error = ''
    try {
      await actions.verifyCode(email, otp)
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Could not sign in.'
    } finally {
      pending = false
    }
  }
</script>

<form onsubmit={submit} class="grid gap-3">
  {#if codeSent}
    <OTPInput
      name="otp"
      required
      bind:value={otp}
      {error}
      controller={codeController}
      disabled={pending}
      onValueChange={() => {
        error = ''
      }}
    >
      {#snippet description()}
        Enter the six-digit code sent to <strong>{email}</strong>.
      {/snippet}
    </OTPInput>
  {:else}
    <Field invalid={Boolean(error)} class="grid gap-2">
      <FieldLabel class="text-sm font-medium">Email address</FieldLabel>
      <Input
        name="email"
        type="email"
        autocomplete="email"
        maxlength={254}
        required
        bind:value={email}
        controller={emailController}
        disabled={pending}
        onValueChange={() => {
          error = ''
        }}
        class="min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      />
      <FieldError class="text-sm text-destructive">{error}</FieldError>
    </Field>
  {/if}
  <Button type="submit" variant="primary" loading={pending} class="w-full">
    {codeSent ? 'Sign in' : 'Send sign-in code'}
  </Button>
  {#if codeSent}
    <div class="flex flex-wrap justify-between gap-2">
      <Button
        onclick={sendCode}
        disabled={pending || secondsUntilResend > 0}
        class="text-xs"
      >
        {secondsUntilResend > 0
          ? `Resend in ${secondsUntilResend}s`
          : 'Resend code'}
      </Button>
      <Button
        disabled={pending}
        class="text-xs"
        onclick={() => {
          codeSent = false
          otp = ''
          error = ''
          secondsUntilResend = 0
          void tick().then(() => emailController.focus())
        }}>Use another email</Button
      >
    </div>
  {/if}
</form>
