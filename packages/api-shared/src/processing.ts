import { z } from 'zod'

export const importTaskSchema = z.object({
  type: z.literal('import'),
  resourceType: z.enum(['image', 'manifest']),
  url: z.url({ protocol: /^https?$/ }),
  expectedId: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  checksum: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  domains: z.array(z.string()).optional()
})

export type ImportTask = z.infer<typeof importTaskSchema>
