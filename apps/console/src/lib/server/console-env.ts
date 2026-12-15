import * as publicEnv from '$app/env/public'

import { parseConsolePublicEnv } from '@allmaps/env/console'

export const consoleEnv = parseConsolePublicEnv(publicEnv)
