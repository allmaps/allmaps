import type { Gcp } from '@allmaps/types'

import { GeneralGcp } from '../../src/index.js'

export const generalGcps2Identity: GeneralGcp[] = [
  {
    source: [0, 0],
    destination: [0, 0]
  },
  {
    source: [0, 1],
    destination: [0, 1]
  }
]

export const generalGcps3Identity: GeneralGcp[] = [
  {
    source: [0, 0],
    destination: [0, 0]
  },
  {
    source: [0, 1],
    destination: [0, 1]
  },
  {
    source: [1, 0],
    destination: [1, 0]
  }
]

export const generalGcps3Polynomial: GeneralGcp[] = [
  {
    source: [0, 0],
    destination: [0, 0]
  },
  {
    source: [0, 1],
    destination: [1, 4]
  },
  {
    source: [1, 0],
    destination: [5, 10]
  }
]

export const generalGcps9Polynomial2: GeneralGcp[] = [
  { source: [620, 205], destination: [-7910800, 5215800] },
  { source: [3110, 250], destination: [-7910000, 5215800] },
  { source: [5730, 405], destination: [-7909200, 5215800] },
  { source: [465, 2245], destination: [-7910800, 5215000] },
  { source: [3000, 2250], destination: [-7910000, 5215000] },
  { source: [5665, 2365], destination: [-7909200, 5215000] },
  { source: [370, 4185], destination: [-7910800, 5214200] },
  { source: [2950, 4150], destination: [-7910000, 5214200] },
  { source: [5660, 4225], destination: [-7909200, 5214200] }
]

export const gcps3: Gcp[] = [
  {
    resource: [518, 991],
    geo: [4.9516614, 52.4633102]
  },
  {
    resource: [4345, 2357],
    geo: [5.0480391, 52.5123762]
  },
  {
    resource: [2647, 475],
    geo: [4.9702906, 52.5035815]
  }
]

export const gcps6: Gcp[] = [
  {
    resource: [1344, 4098],
    geo: [4.4091165, 51.9017125]
  },
  {
    resource: [4440, 3441],
    geo: [4.5029222, 51.9164451]
  },
  {
    resource: [3549, 4403],
    geo: [4.4764224, 51.897309]
  },
  {
    resource: [1794, 2130],
    geo: [4.4199066, 51.9391509]
  },
  {
    resource: [3656, 2558],
    geo: [4.4775683, 51.9324358]
  },
  {
    resource: [2656, 3558],
    geo: [4.4572643, 51.9143043]
  }
]

// These points are correct according to Helmert, except point i=4
export const gcps7: Gcp[] = [
  {
    resource: [0, 0],
    geo: [0, 0]
  },
  {
    resource: [100, 0],
    geo: [20, 0]
  },
  {
    resource: [200, 100],
    geo: [40, 20]
  },
  {
    resource: [200, 200],
    geo: [40, 40]
  },
  {
    resource: [150, 250],
    geo: [40, 100]
  },
  {
    resource: [100, 200],
    geo: [20, 40]
  },
  {
    resource: [0, 100],
    geo: [0, 20]
  }
]

export const gcps10: Gcp[] = [
  { resource: [6933, 3641], geo: [-5.6931398, 56.1290282] },
  {
    resource: [6158, 1470],
    geo: [-6.2921755, 58.5220974]
  },
  {
    resource: [9142, 2240],
    geo: [-2.1077545, 57.687078]
  },
  {
    resource: [9626, 9058],
    geo: [-1.5642528, 50.6648133]
  },
  {
    resource: [8387, 1447],
    geo: [-3.0589806, 58.6152482]
  },
  {
    resource: [11709, 8644],
    geo: [1.5829224, 50.8667829]
  },
  {
    resource: [8995, 5647],
    geo: [-2.8041724, 54.0553335]
  },
  {
    resource: [12903, 6620],
    geo: [4.7685316, 52.9630668]
  },
  {
    resource: [8262, 9534],
    geo: [-3.6827528, 50.2116403]
  },
  {
    resource: [6925, 9356],
    geo: [-5.7572694, 50.055299]
  }
]
