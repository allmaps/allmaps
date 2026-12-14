import { t } from 'elysia'
import { DIRECTORY_ORDER } from '../ordering.js'

export function directoryOrderingSchema<Field extends string>(
  fields: readonly Field[]
) {
  return {
    sort: t.Optional(
      t.Union(
        fields.map((field) => t.Literal(field)),
        {
          description: `Order by ${fields.join(', ')}. Defaults to ${DIRECTORY_ORDER.sort}. Text comparisons ignore case.`
        }
      )
    ),
    dir: t.Optional(
      t.Union([t.Literal('asc'), t.Literal('desc')], {
        description: `Sort direction. Defaults to ${DIRECTORY_ORDER.dir}. Ties use the record ID in the same direction.`
      })
    )
  }
}
