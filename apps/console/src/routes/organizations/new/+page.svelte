<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import { Input } from '@allmaps/ui/input'
  import { submitRemoteFormWithoutReset } from '$lib/remote-form.js'
  import DetailHeading from '$lib/components/DetailHeading.svelte'
  import { directoryBack } from '$lib/directory-navigation.js'
  import { createOrganizationForm } from '../organizations.remote.js'

  const back = $derived(directoryBack('/organizations'))
  const slugPattern = String.raw`^[a-z](?:[a-z0-9\-]*[a-z0-9])?$`
</script>

<div class="max-w-2xl mx-auto px-4 py-8">
  <DetailHeading {back} title="Create organization" />

  {#if createOrganizationForm.result}
    <div
      class="mb-4 px-4 py-3 bg-red-100 text-red-700 rounded-lg border border-red-200 font-sans text-sm"
    >
      Could not create organization. Check the fields and try again.
    </div>
  {/if}

  <div class="bg-white rounded-lg shadow p-6">
    <form
      {...createOrganizationForm.enhance(submitRemoteFormWithoutReset)}
      class="space-y-4"
    >
      <input type="hidden" name="returnTo" value={back.href} />
      <div>
        <label
          for="orgName"
          class="block text-sm font-medium text-gray-700 mb-1"
        >
          Organization Name
        </label>
        <Input
          id="orgName"
          type="text"
          name="name"
          required
          placeholder="New Organization"
        />
      </div>
      <div>
        <label
          for="orgSlug"
          class="block text-sm font-medium text-gray-700 mb-1"
        >
          Slug (URL-friendly identifier)
        </label>
        <Input
          id="orgSlug"
          type="text"
          name="slug"
          required
          pattern={slugPattern}
          placeholder="new-organization"
        />
        <p class="mt-1 text-sm text-gray-500">
          This will be used in URLs and must be unique
        </p>
      </div>

      <div class="flex flex-wrap gap-3 justify-end mt-6">
        <Button href={back.href}>Cancel</Button>
        <Button
          type="submit"
          variant="primary"
          disabled={!!createOrganizationForm.pending}
        >
          {createOrganizationForm.pending
            ? 'Creating...'
            : 'Create Organization'}
        </Button>
      </div>
    </form>
  </div>
</div>
