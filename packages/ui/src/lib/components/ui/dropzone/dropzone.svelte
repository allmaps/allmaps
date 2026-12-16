<script lang="ts">
  import '../../../css/ui-base.css'
  import { keepFocus } from '@ui-sdk/core'
  import {
    FileInput,
    FileInputDropzone,
    FileInputTrigger,
    formatFileSize
  } from '@ui-sdk/svelte/file-input'
  import { Input } from '../../../input.js'
  import { Button } from '../../../button.js'
  import UploadSimpleIcon from 'phosphor-svelte/lib/UploadSimpleIcon'
  import type { ComponentProps, Snippet } from 'svelte'
  import MaskField from './mask-field.svelte'

  let {
    accept,
    maxSize,
    maxSizeLabel,
    validate,
    disabled = false,
    analyzing = false,
    onFile,
    onUrl,
    urlLabel = 'IIIF URL',
    title = 'Drop a file here',
    hint,
    review
  }: Pick<
    ComponentProps<typeof FileInput>,
    'accept' | 'maxSize' | 'validate' | 'disabled'
  > & {
    maxSizeLabel?: string
    analyzing?: boolean
    title?: string
    hint?: string | Snippet
    onFile: (file: File) => void
    urlLabel?: string
    onUrl?: (url: string) => void
    review?: Snippet
  } = $props()

  let address = $state('')
  let message = $state('')
  const descriptionId = $props.id()
  let urlInput = $state<HTMLInputElement | null>(null)
  let fileButton = $state<HTMLButtonElement | HTMLAnchorElement | null>(null)
  let fromUrl = false

  function focusReview(heading: HTMLElement) {
    keepFocus(() => heading)
    return () => keepFocus(() => (fromUrl ? urlInput : fileButton) ?? undefined)
  }

  function submitUrl(event: SubmitEvent) {
    event.preventDefault()
    if (!onUrl || disabled || review) return
    const url = address.trim()
    const parsed = URL.canParse(url) ? new URL(url) : undefined
    if (
      !parsed ||
      !['https:', 'http:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    ) {
      message = 'Enter an HTTP or HTTPS URL without credentials.'
      urlInput?.focus()
      return
    }
    message = ''
    address = ''
    fromUrl = true
    onUrl(url)
  }
</script>

<FileInput
  class="w-full max-w-none"
  {accept}
  {maxSize}
  {validate}
  disabled={disabled || !!review}
  onReject={([rejection]) => {
    const reason = rejection.reasons[0]
    message =
      reason === 'file-too-large' && maxSize
        ? `Choose a file up to ${maxSizeLabel ?? formatFileSize(maxSize)}.`
        : reason === 'file-type'
          ? 'This file type is not supported.'
          : reason
  }}
  onValueChange={(files) => {
    if (files.length && !disabled && !review) {
      message = ''
      address = ''
      fromUrl = false
      onFile(files[0])
    }
  }}
>
  <FileInputDropzone
    class="relative isolate grid min-h-[25rem] place-items-center overflow-hidden rounded-2xl border border-pink-200 bg-white px-4 py-14 text-center text-foreground data-dragging:border-pink data-drag-reject:border-red-700 sm:px-14"
  >
    {#snippet children({ dragging, dragReject })}
      <MaskField active={analyzing || (dragging && !dragReject)} />
      <div
        class="relative flex w-full max-w-md min-w-0 flex-col items-center gap-3 rounded-2xl bg-white px-4 py-6 shadow-sm has-[>h2:focus-visible]:outline-2 has-[>h2:focus-visible]:outline-offset-2 sm:px-7"
      >
        {#if review}
          <h2 tabindex="-1" class="sr-only" {@attach focusReview}>
            Review upload
          </h2>
          {@render review()}
        {:else}
          <UploadSimpleIcon
            size={34}
            weight="regular"
            class="text-pink"
            aria-hidden="true"
          />
          <div class="space-y-1">
            <p
              class={[
                'text-xl font-semibold',
                dragReject ? 'text-red-700' : 'text-pink-900'
              ]}
            >
              {dragReject
                ? 'Unsupported file'
                : dragging
                  ? 'Release to review'
                  : title}
            </p>
            <p id={descriptionId} class="text-sm text-balance text-gray-800">
              {#if typeof hint === 'string'}
                {hint}
              {:else}
                {@render hint?.()}
              {/if}
            </p>
          </div>
          <FileInputTrigger aria-describedby={descriptionId}>
            {#snippet render({ props })}
              <Button {...props} bind:ref={fileButton} variant="primary"
                >Choose file</Button
              >
            {/snippet}
          </FileInputTrigger>
          {#if onUrl}
            <form
              onsubmit={submitUrl}
              class="flex w-full flex-wrap items-center justify-end gap-2"
            >
              <Input
                aria-label={urlLabel}
                placeholder="Paste URL"
                bind:ref={urlInput}
                bind:value={address}
                {disabled}
                inputmode="url"
                class="w-56 grow"
              />
              <Button type="submit" disabled={disabled || !address.trim()}
                >Review</Button
              >
            </form>
          {/if}
          {#if message}
            <p
              role="alert"
              class="rounded-lg border border-red-200 bg-red-100 px-3 py-2 text-sm wrap-anywhere text-red-700"
            >
              {message}
            </p>
          {/if}
        {/if}
      </div>
    {/snippet}
  </FileInputDropzone>
</FileInput>
