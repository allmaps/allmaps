const terms = 'https://schemas.allmaps.org/terms/'
const dcterms = 'http://purl.org/dc/terms/'

const analysisFields = {
  scale: {
    id: terms + 'resourcePixelsPerGroundMetre',
    description:
      'Average number of source-image pixels per metre on the ground, calculated as the square root of the ratio of mask area in square pixels to ground area in square metres.'
  },
  area: {
    id: terms + 'maskAreaSquareMetres',
    description:
      'Ground area enclosed by the georeferenced map’s resource mask, in square metres.'
  },
  year: {
    id: terms + 'year',
    description:
      'Map year inferred from IIIF metadata. Allmaps prefers canvas-level evidence and falls back to manifest-level evidence. It omits the year when the values at the preferred level disagree.'
  }
} as const

export const annotationMetadataTerms = {
  hasVersion: { '@id': dcterms + 'hasVersion', '@type': '@id' },
  allmapsAnalysis: {
    '@id': terms + 'analysis',
    '@context': {
      '@vocab': terms,
      ...Object.fromEntries(
        Object.entries(analysisFields).map(([field, { id }]) => [field, id])
      )
    }
  }
} as const

export const annotationMetadataContext = {
  '@context': { '@version': 1.1, ...annotationMetadataTerms }
}

export const annotationMetadataVocabulary = {
  '@context': {
    rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
    rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
    '@language': 'en'
  },
  '@graph': Object.entries(analysisFields).map(
    ([field, { id, description }]) => ({
      '@id': id,
      '@type': 'rdf:Property',
      'rdfs:label': field,
      'rdfs:comment': description
    })
  )
}
