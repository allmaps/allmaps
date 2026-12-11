import { mapDerivedMetadata } from './schema/map-derived-metadata.js'
import { derivedMetadata } from './schema/derived-metadata.js'
import { ops, snapshots } from './schema/sharedb.js'
import {
  users,
  sessions,
  deviceCodes,
  accounts,
  verifications,
  organizations,
  members,
  invitations,
  authRelations
} from './schema/auth.js'
import { maps, mapsLatest, mapsRelationsPart } from './schema/maps.js'
import {
  organizationUrls,
  organizationsRelationsPart
} from './schema/organizations.js'
import { listItems, lists, listsRelationsPart } from './schema/lists.js'
import {
  images,
  imageAliases,
  canvases,
  manifests,
  canvasesToImages,
  manifestsToCanvases,
  iiifRelationsPart
} from './schema/iiif.js'

import { statisticsDaily } from './schema/statistics.js'

export const schema = {
  statisticsDaily,
  mapDerivedMetadata,
  derivedMetadata,
  ops,
  snapshots,
  users,
  sessions,
  deviceCodes,
  accounts,
  verifications,
  organizations,
  members,
  invitations,
  maps,
  mapsLatest,
  listItems,
  lists,
  images,
  imageAliases,
  canvases,
  manifests,
  canvasesToImages,
  manifestsToCanvases,
  organizationUrls
}

export const relations = {
  ...authRelations,
  organizations: {
    ...authRelations.organizations,
    ...organizationsRelationsPart.organizations
  },
  ...iiifRelationsPart,
  ...listsRelationsPart,
  ...mapsRelationsPart,
  organizationUrls: organizationsRelationsPart.organizationUrls
}
