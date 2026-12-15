import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { registrationModule, screenshotIntegration } from './integration.ts'
import type { ScreenshotIntegrationOptions } from './integration.ts'

export { registrationModule } from './integration.ts'

import type { Plugin } from 'vite'

type Collection = {
  directory: string
  manifest: string
}

/** Collect resolved Screenshot props during SvelteKit prerendering. */
export function screenshots(
  options: ScreenshotIntegrationOptions = {}
): Plugin {
  const collections = new WeakMap<object, Collection>()
  return {
    ...screenshotIntegration(options, (environment) => {
      const collection = collections.get(environment)
      return collection ? registrationModule(collection.directory) : undefined
    }),
    async buildStart() {
      const config = this.environment.config
      if (config.command !== 'build' || !config.build.ssr) return
      const collection = {
        directory: mkdtempSync(path.join(tmpdir(), 'allmaps-screenshots-')),
        manifest: path.resolve(
          config.root,
          options.manifest ?? '.screenshots/manifest.json'
        )
      }
      collections.set(this.environment, collection)
      // A failed build must not leave a previous build's registry looking current.
      await rm(collection.manifest, { force: true })
    },
    async buildEnd(error) {
      if (!error) return
      const collection = collections.get(this.environment)
      if (collection) {
        collections.delete(this.environment)
        await rm(collection.directory, { recursive: true, force: true })
      }
    },
    // Kit 3 prerenders after the SSR and client bundles have both closed.
    buildApp: {
      order: 'post',
      async handler({ environments }) {
        const collection = collections.get(environments.ssr)
        if (!collection) return
        try {
          // Kit loads this plugin during sync, before @allmaps/ui is built.
          const { writeManifest } = await import('./manifest.ts')
          const manifest = await writeManifest(
            collection.directory,
            collection.manifest
          )
          environments.ssr.logger.info(
            `Collected ${manifest.screenshots.length} screenshots in ${collection.manifest}`
          )
        } finally {
          collections.delete(environments.ssr)
          await rm(collection.directory, { recursive: true, force: true })
        }
      }
    }
  }
}
