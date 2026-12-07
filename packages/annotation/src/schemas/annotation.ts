import { z } from 'zod'

import { isAnnotation0BeforeParse } from '../before-parse.js'

import {
  AnnotationSchema as Annotation0Schema,
  AnnotationPageSchema as AnnotationPage0Schema,
  FeaturePropertiesSchema as Annotation0FeaturePropertiesSchema,
  SvgSelectorSchema as SvgSelector0Schema
} from './annotation/annotation.0.js'
import {
  AnnotationSchema as Annotation1Schema,
  Source1Schema,
  Source2Schema,
  Canvas3Schema,
  AnnotationPageSchema as AnnotationPage1Schema,
  FeaturePropertiesSchema as Annotation1FeaturePropertiesSchema,
  SvgSelectorSchema as SvgSelector1Schema,
  TargetSchema as Target1Schema,
  SourceSchema as CoreSourceSchema
} from './annotation/annotation.1.js'
import {
  AnnotationMetadataSchema,
  resourceLinks,
  ResourceTypeSchema,
  PointGeometrySchema,
  ImageServiceSchema,
  TransformationSchema,
  PartOfSchema
} from './shared.js'

const AnnotationWithAllmapsSchema = Annotation1Schema.extend({
  hasVersion: AnnotationMetadataSchema.shape.hasVersion,
  body: Annotation1Schema.shape.body.extend({
    allmapsAnalysis: AnnotationMetadataSchema.shape.allmapsAnalysis
  }),
  target: Target1Schema.extend({
    source: z.union([
      Source1Schema.extend(resourceLinks),
      Source2Schema.extend(resourceLinks),
      Canvas3Schema.extend(resourceLinks)
    ])
  })
})
const AnnotationPageWithAllmapsSchema = AnnotationPage1Schema.extend({
  items: AnnotationWithAllmapsSchema.array()
})

// Dispatch each item independently so mixed pages keep the failing field's path.
const AnnotationAllVersionsSchema = z.transform((input, ctx) => {
  const schema = isAnnotation0BeforeParse(input)
    ? Annotation0Schema
    : Annotation1Schema
  const result = schema.safeParse(input)
  if (result.success) return result.data
  for (const issue of result.error.issues) ctx.addIssue({ ...issue })
  return z.NEVER
})

const AnnotationPageAllVersionsSchema = AnnotationPage1Schema.extend({
  items: AnnotationAllVersionsSchema.array()
})

const FeaturePropertiesAllVersionsSchema = z.union([
  Annotation0FeaturePropertiesSchema,
  Annotation1FeaturePropertiesSchema
])

export {
  Annotation0Schema,
  AnnotationPage0Schema,
  Annotation0FeaturePropertiesSchema,
  Annotation1Schema,
  AnnotationPage1Schema,
  Annotation1FeaturePropertiesSchema,
  SvgSelector0Schema,

  // Default schemas
  Annotation1Schema as AnnotationSchema,
  AnnotationPage1Schema as AnnotationPageSchema,
  AnnotationWithAllmapsSchema,
  AnnotationPageWithAllmapsSchema,
  Annotation1FeaturePropertiesSchema as FeaturePropertiesSchema,
  SvgSelector1Schema as SvgSelectorSchema,
  Target1Schema as TargetSchema,
  CoreSourceSchema as SourceSchema,

  // All versions
  AnnotationAllVersionsSchema,
  AnnotationPageAllVersionsSchema,
  FeaturePropertiesAllVersionsSchema,

  // Shared schemas
  PointGeometrySchema,
  ImageServiceSchema,
  TransformationSchema,
  PartOfSchema,
  ResourceTypeSchema
}
