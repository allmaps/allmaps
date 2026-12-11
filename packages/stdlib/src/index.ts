export {
  identityAffineTransform,
  affineTransformPoint,
  affineTransformPoints,
  affineTransformBbox,
  createAffineTransform,
  multiplyAffineTransform,
  rotationAffineTransform,
  rotateAffineTransform,
  scalingAffineTransform,
  scaleAffineTransform,
  translationAffineTransform,
  translateAffineTransform,
  rebaseAffineTransform,
  rebaseOriginAffineTransform,
  composeAffineTransform,
  invertAffineTransform,
  getAffineTransformDeterminant,
  getAffineTransformScaleX,
  getAffineTransformScaleY,
  getAffineTransformScales,
  getAffineTransformScale,
  affineTransformToMatrix4
} from './affine-transform.js'

export {
  fetchAnnotationsFromApi,
  getMapQueryCredentials,
  PUBLIC_API_MAX_LIMIT
} from './api.js'

export { getGeoreferenceAnnotationItems } from './georeference-annotations.js'

export {
  computeMinMax,
  clipValue,
  clipPoint,
  clipPointLngLatProjection,
  clipPointWebMercatorProjection,
  computeBbox,
  computeRotatedBboxProperties,
  combineBboxes,
  doBboxesIntersect,
  intersectBboxes,
  pointInBbox,
  ringIsBboxRectangle,
  polygonIsBboxRectangle,
  bufferBbox,
  bufferBboxByRatio,
  bboxToRectangle,
  bboxToPolygon,
  bboxToLine,
  bboxToDiameter,
  geometryToDiameter,
  bboxToCenter,
  bboxToSize,
  bboxToResolution,
  rectangleToSize,
  convexHull,
  sizesToScale,
  scaleBbox,
  scaleSize,
  sizeToResolution,
  sizeToCenter,
  sizeToBbox,
  sizeToRectangle,
  bboxesToScale,
  rectanglesToScale
} from './bbox.js'

export {
  getPropertyFromCacheOrComputation,
  getPropertyFromDoubleCacheOrComputation,
  getPropertyFromTripleCacheOrComputation,
  getPropertyFromQuadrupleCacheOrComputation,
  getPropertyFromQuintupleCacheOrComputation
} from './cache.js'

export {
  rgbToHex,
  rgbaToHex,
  hexToRgb,
  hexToRgba,
  hexToOpaqueRgba,
  hexToFractionalRgb,
  hexToFractionalRgba,
  hexToFractionalOpaqueRgba
} from './color.js'

export {
  ResourceFetchError,
  fetchUrl,
  fetchJson,
  fetchImageInfo,
  fetchImageBitmap
} from './fetch.js'

export type { ResourceFetchErrorKind } from './fetch.js'

export {
  isGeojsonPoint,
  isGeojsonLineString,
  isGeojsonPolygon,
  isGeojsonMultiPoint,
  isGeojsonMultiLineString,
  isGeojsonMultiPolygon,
  isGeojsonGeometry,
  isGeojsonMultiGeometry,
  geojsonPointToPoint,
  geojsonLineStringToLineString,
  geojsonPolygonToRing,
  geojsonPolygonToPolygon,
  geojsonMultiPointToMultiPoint,
  geojsonMultiLineStringToMultiLineString,
  geojsonMultiPolygonToMultiPolygon,
  geojsonGeometryToGeometry,
  geojsonGeometryToSvgGeometry,
  geojsonGeometryToGeojsonFeature,
  geojsonFeaturesToGeojsonFeatureCollection,
  geojsonGeometriesToGeojsonFeatureCollection,
  geojsonFeatureToGeojsonGeometry,
  geojsonFeatureCollectionToGeojsonGeometries,
  expandGeojsonMultiPointToGeojsonPoints,
  expandGeojsonMultiLineStringToGeojsonLineStrings,
  expandGeojsonMultiPolygonToGeojsonPolygons,
  expandGeojsonMultiGeometryToGeojsonGeometries,
  contractGeojsonPointsToGeojsonMultiPoint,
  contractGeojsonLineStringsToGeojsonMultiLineString,
  contractGeojsonPolygonsToGeojsonMultiPolygon,
  contractGeojsonGeometriesToGeojsonMultiGeometry,
  mergeGeojsonFeaturesCollections
} from './geojson.js'

export {
  isPoint,
  isLineString,
  isRing,
  isPolygon,
  isMultiPoint,
  isMultiLineString,
  isMultiPolygon,
  isGeometry,
  closeRing,
  uncloseRing,
  closePolygon,
  unclosePolygon,
  closeMultiPolygon,
  uncloseMultiPolygon,
  conformLineString,
  conformRing,
  conformPolygon,
  conformMultiLineString,
  conformMultiPolygon,
  pointToGeojsonPoint,
  lineStringToGeojsonLineString,
  ringToGeojsonPolygon,
  polygonToGeojsonPolygon,
  multiPointToGeojsonMultiPoint,
  multiLineStringToGeojsonMultiLineString,
  multiPolygonToGeojsonMultiPolygon,
  geometryToGeojsonGeometry,
  geometryToSvgGeometry,
  isClosed,
  isEqualPoint,
  isEqualPointArray,
  isEqualPointArrayArray,
  pointsAndPointsToLines,
  lineStringToLines,
  pointToPixel,
  pixelToIntArrayIndex,
  flipX,
  flipY,
  mixNumbers,
  mixPoints,
  mixLineStrings,
  mixAffineTransform,
  midPoint,
  lineAngle,
  stepDistanceAngle,
  distance,
  squaredDistance,
  rms,
  triangleArea,
  invertPoint,
  invertPoints,
  scalePoint,
  scalePoints,
  translatePoint,
  translatePoints,
  rotatePoint,
  rotatePoints,
  triangleAngles,
  threePointsToAngle
} from './geometry.js'

export {
  degreesToRadians,
  radiansToDegrees,
  angle,
  angularMean,
  groupBy,
  rotateArray,
  isEqualArray,
  arrayDifference,
  arrayUnique,
  arrayRepeated,
  arrayContains,
  subSetArray,
  equalSet,
  objectDifference,
  omit,
  isValidHttpUrl,
  camelCaseToWords
} from './main.js'

export { getFullResourceMask } from './masks.js'

export {
  newArrayMatrix,
  arrayMatrixSize,
  multiplyArrayMatrix,
  subArrayMatrix,
  transposeArrayMatrix,
  pasteArrayMatrix,
  pasteArrayMatrixInPlace,
  sliceArrayMatrix,
  shallowCopyArrayMatrix,
  newBlockArrayMatrix
} from './matrix.js'

export {
  mergeOptions,
  mergeOptionsUnlessUndefined,
  mergeTwoOptionsUnlessUndefined,
  mergePartialOptions,
  removeUndefinedOptions,
  optionKeysToUndefinedOptions,
  optionKeysByMapIdToUndefinedOptionsByMapId
} from './options.js'

export {
  polygonSelfIntersectionPoints,
  linesIntersectionPoint,
  prolongedLinesIntersectionPoint
} from './self-intersect.js'

export {
  isSvgCircle,
  isSvgLine,
  isSvgPolyLine,
  isSvgRect,
  isSvgPolygon,
  stringToSvgGeometriesGenerator,
  svgGeometriesToSvgString,
  svgGeometryToString,
  mapToResourceMaskSvgPolygon,
  svgGeometryToGeometry
} from './svg.js'
