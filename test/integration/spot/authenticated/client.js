import { it } from 'node:test'
import Kraken from 'kraken-api-client'

const apiKey = process.env.KRAKEN_API_KEY ?? ''
const apiSecret = process.env.KRAKEN_API_SECRET ?? ''

if ((apiKey && !apiSecret) || (!apiKey && apiSecret)) {
  throw new Error('Both KRAKEN_API_KEY and KRAKEN_API_SECRET must be set')
}

export const hasCredentials = Boolean(apiKey && apiSecret)
export const authenticatedIt = hasCredentials ? it : it.skip

export function createAuthenticatedClient() {
  return new Kraken({ apiKey, apiSecret })
}
