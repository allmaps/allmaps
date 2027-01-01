import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { fromDbRow } from '@allmaps/api-shared'

import { createDataExportWriters } from './writers.ts'
import { streamMaps } from './stream.ts'

import type { ApiMap } from '@allmaps/api-shared/types'
import type { DataExportEnv } from '@allmaps/env/data-export'
import type { DataExportWriters, OrganizationMetadata } from './writers.ts'

const partnerPlans = new Set(['supporter', 'innovator'])

export async function exportData(env: DataExportEnv) {
  const tilesOnly = env.DATA_EXPORT_MODE === 'pmtiles'
  const writers = await createDataExportWriters({
    outputDirectory: env.DATA_EXPORT_OUTPUT_DIR,
    tilesOnly
  })
  const organizationWriters = tilesOnly
    ? undefined
    : createOrganizationDataExportWriters({
        outputDirectory: env.DATA_EXPORT_OUTPUT_DIR
      })

  try {
    const organizations = await streamMaps({
      batchSize: env.DATA_EXPORT_BATCH_SIZE,
      databaseUrl: env.DATABASE_URL,
      async onRow(row) {
        try {
          const map = fromDbRow(
            row,
            env.ANNOTATIONS_BASE_URL,
            env.PUBLIC_THUMBNAILS_BASE_URL
          )

          const organization = row.image?.organizationUrl?.organization
          const metadata = organization
            ? {
                organizationId: organization.id,
                organizationName: organization.name.trim() || undefined,
                isPartner: partnerPlans.has(organization.plan ?? '')
              }
            : undefined
          await writers.writeMap(map, metadata)

          if (
            organizationWriters &&
            organization?.slug &&
            metadata?.isPartner
          ) {
            await organizationWriters.writeMap(organization.slug, map, metadata)
          }
        } catch (error) {
          throw new Error(`Unable to export map ${row.map.id}`, {
            cause: error
          })
        }
      }
    })
    await writeFile(
      join(env.DATA_EXPORT_OUTPUT_DIR, 'organizations.json'),
      JSON.stringify(organizations)
    )
  } finally {
    await Promise.all([writers.close(), organizationWriters?.close()])
  }
}

function createOrganizationDataExportWriters({
  outputDirectory
}: {
  outputDirectory: string
}) {
  const writersByOrganizationSlug = new Map<string, DataExportWriters>()

  return {
    async writeMap(
      organizationSlug: string,
      map: ApiMap,
      metadata: OrganizationMetadata
    ) {
      let writers = writersByOrganizationSlug.get(organizationSlug)

      if (!writers) {
        writers = await createDataExportWriters({
          outputDirectory: join(
            outputDirectory,
            'organizations',
            organizationSlug
          ),
          includeDomainCounts: false
        })
        writersByOrganizationSlug.set(organizationSlug, writers)
      }

      await writers.writeMap(map, metadata)
    },
    async close() {
      await Promise.all(
        [...writersByOrganizationSlug.values()].map((writers) =>
          writers.close()
        )
      )
    }
  }
}
