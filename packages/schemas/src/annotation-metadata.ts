const terms = 'https://schemas.allmaps.org/terms/'
const dcterms = 'http://purl.org/dc/terms/'
const presentation = 'http://iiif.io/api/presentation/3#'

export const annotationMetadataTerms = {
  hasVersion: { '@id': dcterms + 'hasVersion', '@type': '@id' },
  annotationPages: {
    '@id': dcterms + 'isPartOf',
    '@container': '@set',
    '@context': {
      AnnotationPage:
        'http://www.w3.org/ns/activitystreams#OrderedCollectionPage',
      about: {
        '@id': dcterms + 'subject',
        '@context': {
          Canvas: presentation + 'Canvas',
          Manifest: presentation + 'Manifest',
          ImageService1: 'http://iiif.io/api/image/1#ImageService',
          ImageService2: 'http://iiif.io/api/image/2#ImageService',
          ImageService3: 'http://iiif.io/api/image/3#ImageService'
        }
      }
    }
  },
  allmapsAnalysis: {
    '@id': terms + 'analysis',
    '@context': {
      '@vocab': terms,
      scale: terms + 'resourcePixelsPerGroundMetre',
      area: terms + 'maskAreaSquareMetres'
    }
  }
} as const

export const annotationMetadataContext = {
  '@context': { '@version': 1.1, ...annotationMetadataTerms }
}
