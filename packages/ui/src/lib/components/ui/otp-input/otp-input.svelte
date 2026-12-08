<script lang="ts">
  import type { Snippet } from 'svelte'
  import {
    Field,
    FieldDescription,
    FieldError,
    FieldLabel
  } from '@ui-sdk/svelte/field'
  import {
    OTPInput,
    OTPInputGroup,
    OTPInputSlot,
    type OTPInputController
  } from '@ui-sdk/svelte/otp-input'

  let {
    value = $bindable(''),
    label = 'Verification code',
    description,
    error,
    name,
    disabled = false,
    required = false,
    controller,
    onValueChange
  }: {
    value?: string
    label?: string
    description?: Snippet
    error?: string
    name?: string
    disabled?: boolean
    required?: boolean
    controller?: OTPInputController
    onValueChange?: (value: string) => void
  } = $props()
</script>

<Field invalid={Boolean(error)} class="grid gap-2">
  <FieldLabel class="text-sm font-medium">{label}</FieldLabel>
  {#if description}
    <FieldDescription class="wrap-break-word text-sm text-muted-foreground">
      {@render description()}
    </FieldDescription>
  {/if}
  <OTPInput
    {name}
    maxLength={6}
    pattern="digits"
    inputMode="numeric"
    autoComplete="one-time-code"
    {required}
    bind:value
    {controller}
    {disabled}
    {onValueChange}
    class="w-full"
  >
    <OTPInputGroup class="grid w-full grid-cols-6 gap-2">
      {#each [0, 1, 2, 3, 4, 5] as index (index)}
        <OTPInputSlot
          {index}
          class={[
            'relative flex h-11 min-w-0 items-center justify-center rounded-md border bg-background text-xl text-foreground data-active:border-primary data-active:ring-2 data-active:ring-primary/30 data-disabled:opacity-50',
            error ? 'border-destructive' : 'border-border'
          ]}
        >
          {#snippet children({ char, hasFakeCaret })}
            {char ?? ''}
            {#if hasFakeCaret}
              <span
                aria-hidden="true"
                class="pointer-events-none absolute h-5 w-px animate-pulse bg-foreground motion-reduce:animate-none"
              ></span>
            {/if}
          {/snippet}
        </OTPInputSlot>
      {/each}
    </OTPInputGroup>
  </OTPInput>
  <FieldError class="text-sm text-destructive">{error}</FieldError>
</Field>
