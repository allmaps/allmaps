import { Image } from '@allmaps/iiif-parser'
import { t } from 'elysia'
import { generateId } from '@allmaps/id'
import { matchesServiceAuthorization } from '@allmaps/api-shared/service-auth'
import { setCacheControl } from '@allmaps/api-shared'
import { createElysia, error } from '../../elysia.js'
import { checksumSchema } from '../../openapi.js'
import { submit, type ProcessingQueue } from '../../imports.js'

export function createIiifImportRoutes(queue?: ProcessingQueue) {
  return createElysia({ name: 'iiif-imports' }).post(
    '/internal/iiif/imports/:imageId',
    async ({ db, env, request, params, body, set }) => {
      setCacheControl(set, 'private-no-store')
      if (
        !env.LIVE_IMPORT_SECRET ||
        !matchesServiceAuthorization(
          request.headers.get('authorization'),
          env.LIVE_IMPORT_SECRET
        )
      )
        return error(401, 'Live authorization required')
      const expectedId = await generateId(body.uri)
      if (
        (await generateId(body.imageUri)) !== params.imageId ||
        (body.type === 'image' && expectedId !== params.imageId)
      )
        return error(400, 'Source does not match edited image')
      const url = body.type === 'image' ? Image.getInfoUrl(body.uri) : body.uri
      return submit(
        db,
        queue,
        body.type,
        { url, checksum: body.checksum },
        {
          expectedId,
          ...(body.type === 'manifest'
            ? {
                editedImage: { uri: body.imageUri, serviceUri: body.serviceUri }
              }
            : {})
        }
      )
    },
    {
      params: t.Object({ imageId: checksumSchema }),
      body: t.Object({
        imageUri: t.String({ format: 'uri' }),
        serviceUri: t.Optional(t.String({ format: 'uri' })),
        type: t.Union([t.Literal('image'), t.Literal('manifest')]),
        uri: t.String({ format: 'uri' }),
        checksum: checksumSchema
      }),
      detail: { hide: true }
    }
  )
}
