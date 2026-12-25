<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import { Input } from '@allmaps/ui/input'
  import { createListForm } from '$lib/lists.remote.js'
  import { submitRemoteFormWithoutReset } from '$lib/remote-form.js'
  import DetailHeading from '$lib/components/DetailHeading.svelte'
  import { routes } from '$lib/routes.js'
</script>

<div class="max-w-xl mx-auto px-4 py-8">
  <DetailHeading back="/profile/lists" title="New list" />

  <div class="bg-white rounded-lg shadow p-6">
    <form
      {...createListForm.enhance(submitRemoteFormWithoutReset)}
      class="space-y-4"
    >
      <div>
        <label for="name" class="block text-sm font-medium text-gray-700 mb-1">
          Name <span class="text-red-500">*</span>
        </label>
        <Input
          id="name"
          type="text"
          name="name"
          required
          placeholder="My List"
        />
        <p class="mt-1 text-xs text-gray-500">
          Display name. Spaces and capital letters are allowed.
        </p>
      </div>

      {#if createListForm.result}
        <p class="text-sm text-red-600">Could not create list.</p>
      {/if}

      <div class="flex flex-wrap gap-3 pt-2">
        <Button
          type="submit"
          disabled={!!createListForm.pending}
          variant="primary"
        >
          {createListForm.pending ? 'Creating...' : 'Create List'}
        </Button>
        <Button href={routes.profileLists()}>Cancel</Button>
      </div>
    </form>
  </div>
</div>
