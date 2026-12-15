<script lang="ts">
  import { createListForm } from '$lib/lists.remote.js'
  import { submitRemoteFormWithoutReset } from '$lib/remote-form.js'
  import { routes } from '$lib/routes.js'
</script>

<div class="max-w-xl mx-auto px-4 py-8">
  <div class="mb-8">
    <h1 class="text-3xl font-bold">New List</h1>
  </div>

  <div class="bg-white rounded-lg shadow p-6">
    <form
      {...createListForm.enhance(submitRemoteFormWithoutReset)}
      class="space-y-4"
    >
      <div>
        <label for="name" class="block text-sm font-medium text-gray-700 mb-1">
          Name <span class="text-red-500">*</span>
        </label>
        <input
          id="name"
          {...createListForm.fields.name.as('text')}
          required
          placeholder="My List"
          class="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <p class="mt-1 text-xs text-gray-500">
          Display name. Spaces and capital letters are allowed.
        </p>
      </div>

      {#if createListForm.result}
        <p class="text-sm text-red-600">Could not create list.</p>
      {/if}

      <div class="flex gap-3 pt-2">
        <button
          type="submit"
          disabled={!!createListForm.pending}
          class="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {createListForm.pending ? 'Creating...' : 'Create List'}
        </button>
        <a
          href={routes.profileLists()}
          class="px-4 py-2 border border-gray-300 rounded hover:bg-gray-50"
        >
          Cancel
        </a>
      </div>
    </form>
  </div>
</div>
