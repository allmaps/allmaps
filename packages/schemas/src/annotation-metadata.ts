const terms = 'https://schemas.allmaps.org/terms/'
const dcterms = 'http://purl.org/dc/terms/'

export const annotationMetadataTerms = {
  hasVersion: { '@id': dcterms + 'hasVersion', '@type': '@id' },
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
