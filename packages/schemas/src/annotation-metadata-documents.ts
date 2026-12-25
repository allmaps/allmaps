const origin = 'https://schemas.allmaps.org'
const directory = '/annotation-metadata/1'
const terms = origin + '/terms/'
const presentation = 'https://iiif.io/api/presentation/3.0/'

type Field = {
  path: string
  description: string
} & (
  | { term: string; label: string; reference?: never }
  | { term?: never; label?: never; reference?: string }
)

// Paths are relative to body._allmaps. Only Allmaps-owned IRIs define new RDF properties.
const fields: Field[] = [
  {
    path: '_allmaps',
    term: origin + '/map/_allmaps',
    label: 'Allmaps metadata',
    description:
      'Allmaps metadata for a georeferenced map. The metadata is a separate node in the annotation body.'
  },
  {
    path: 'id',
    term: terms + 'georeferenceAnnotation',
    label: 'Georeference annotation',
    description:
      'URL of the Georeference Annotation for this map. This property links the metadata node to the annotation.'
  },
  {
    path: 'version',
    reference:
      'https://www.dublincore.org/specifications/dublin-core/dcmi-terms/terms/hasVersion/',
    description:
      'URL of the specific version of the map annotation represented in this response.'
  },
  {
    path: 'image',
    term: terms + 'imageAnnotationPage',
    label: 'Image annotation page',
    description:
      'The Allmaps Annotation Page for the source image, when the image is known.'
  },
  {
    path: 'image.id',
    description:
      'URL identifying the Allmaps image Annotation Page. This is the page containing the annotations associated with the image.'
  },
  {
    path: 'image.version',
    reference:
      'https://www.dublincore.org/specifications/dublin-core/dcmi-terms/terms/hasVersion/',
    description: 'URL of the specific version of the image Annotation Page.'
  },
  {
    path: 'image.thumbnail',
    reference: presentation + '#thumbnail',
    description:
      'Available thumbnail images of the source image, ordered from smallest to largest requested size. Omitted when thumbnails are unavailable.'
  },
  {
    path: 'image.thumbnail[].id',
    reference: presentation + '#id',
    description: 'URL of this thumbnail image file.'
  },
  {
    path: 'image.thumbnail[].type',
    reference: presentation + '#type',
    description: 'IIIF resource type of the thumbnail. Allmaps returns Image.'
  },
  {
    path: 'image.thumbnail[].format',
    reference: presentation + '#format',
    description: 'Media type of the thumbnail file. Allmaps returns image/webp.'
  },
  {
    path: 'image.thumbnail[].width',
    reference: presentation + '#width',
    description: 'Width of this thumbnail in pixels.'
  },
  {
    path: 'image.thumbnail[].height',
    reference: presentation + '#height',
    description: 'Height of this thumbnail in pixels.'
  },
  {
    path: 'image.canvases',
    term: terms + 'canvasAnnotationPage',
    label: 'Canvas annotation page',
    description:
      'Allmaps Annotation Pages for the IIIF Canvases associated with this image. The array can be empty.'
  },
  {
    path: 'image.canvases[].id',
    description: 'URL identifying the Allmaps Annotation Page for this Canvas.'
  },
  {
    path: 'image.canvases[].manifests',
    term: terms + 'manifestAnnotationPage',
    label: 'Manifest annotation page',
    description:
      'Allmaps Annotation Pages for the IIIF Manifests containing this Canvas. A Canvas can belong to multiple Manifests.'
  },
  {
    path: 'image.canvases[].manifests[].id',
    description:
      'URL identifying the Allmaps Annotation Page for this Manifest.'
  },
  {
    path: 'analysis',
    term: terms + 'analysis',
    label: 'Map analysis',
    description:
      'Summary of georeferencing checks for the current map revision. Omitted until a result is available.'
  },
  {
    path: 'analysis.warnings',
    term: terms + 'warningCode',
    label: 'Warning code',
    description:
      'Distinct warning codes reported by the analyzer. The array is empty when there are no warnings.'
  },
  {
    path: 'analysis.errors',
    term: terms + 'errorCode',
    label: 'Error code',
    description:
      'Distinct error codes reported by the analyzer. The array is empty when there are no errors.'
  },
  {
    path: 'prominentColors',
    term: terms + 'prominentColors',
    label: 'Prominent colors',
    description:
      'Up to two groups of similar colors detected in the masked thumbnail, ranked by decreasing share of sampled pixels. Omitted when no result is available.'
  },
  {
    path: 'prominentColors[].rgb',
    term: terms + 'rgb',
    label: 'RGB color',
    description:
      'Representative color of the group, expressed as three integer channel values from 0 to 255 in red, green, blue order.'
  },
  {
    path: 'prominentColors[].share',
    term: terms + 'sampledPixelFraction',
    label: 'Sampled pixel fraction',
    description:
      'Fraction of sampled, nontransparent pixels inside the map mask that belong to this color group. A value of 0.821 means 82.1%. The reported groups can cover less than the entire sample.'
  },
  {
    path: 'year',
    term: terms + 'inferredMapYear',
    label: 'Inferred map year',
    description:
      'Map year inferred from IIIF metadata. Allmaps prefers Canvas-level evidence and falls back to Manifest-level evidence. The year is omitted when evidence is missing or the years at the preferred level disagree.'
  },
  {
    path: 'scale',
    term: terms + 'resourcePixelsPerGroundMetre',
    label: 'Resource pixels per ground metre',
    description:
      'Average source-image pixels per ground metre, calculated as the square root of the ratio of the mask area in square pixels to its ground area in square metres.'
  },
  {
    path: 'area',
    term: terms + 'maskAreaSquareMetres',
    label: 'Mask area in square metres',
    description:
      'Ground area enclosed by the georeferenced map mask, in square metres.'
  }
]

const context = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  '@language': 'en'
}
const documentation = directory + '/properties.html'
const vocabulary = directory + '/vocabulary.json'

export function annotationMetadataDocuments() {
  const documents = new Map<string, string>()
  const definitions = fields.flatMap(({ path, term, label, description }) => {
    if (!term) return []
    const definition = {
      '@id': term,
      '@type': 'rdf:Property',
      'rdfs:label': label,
      'rdfs:comment': description,
      'rdfs:isDefinedBy': { '@id': origin + vocabulary },
      'rdfs:seeAlso': { '@id': origin + documentation + '#' + path }
    }
    documents.set(
      new URL(term).pathname,
      JSON.stringify({ '@context': context, ...definition }, null, 2) + '\n'
    )
    return [definition]
  })
  documents.set(
    vocabulary,
    JSON.stringify({ '@context': context, '@graph': definitions }, null, 2) +
      '\n'
  )
  const rows = fields.map(({ path, description, term, reference }) => {
    const link = term ? new URL(term).pathname : reference
    const name = `<code>${path}</code>`
    return `<tr id="${path}"><th scope="row">${link ? `<a href="${link}">${name}</a>` : name}</th><td>${description}</td></tr>`
  })
  documents.set(
    documentation,
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Allmaps annotation metadata</title>
  <link rel="alternate" type="application/ld+json" href="vocabulary.json">
</head>
<body>
  <main>
    <h1>Allmaps annotation metadata</h1>
    <p>The first row describes <code>body._allmaps</code>. All other paths start inside that object. Brackets indicate an array entry.</p>
    <p><a href="context.json">JSON-LD context</a> · <a href="vocabulary.json">RDF vocabulary</a></p>
    <table>
      <thead><tr><th scope="col">JSON path</th><th scope="col">Meaning</th></tr></thead>
      <tbody>${rows.join('\n')}</tbody>
    </table>
  </main>
</body>
</html>
`
  )
  return documents
}
