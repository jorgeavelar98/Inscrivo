import 'server-only'
import { env } from '@/lib/env'
import type { PlaceDetails } from './draft'

/**
 * Google Places API (New), for /ops → Onboard: find a business by name and city, then read its
 * full details to build a draft (src/lib/places/draft.ts does the mapping; nothing here touches
 * the database). Ported from InscrivoSites' scripts/lib/google-places.ts, minus the interactive
 * CLI bits. Each `getPlaceDetails` call is one Enterprise SKU (~$0.035); callers should cache
 * nothing beyond one onboarding session's own draft.
 */

const FIELD_MASK = [
  'id', 'displayName', 'formattedAddress', 'nationalPhoneNumber', 'websiteUri',
  'rating', 'userRatingCount', 'types', 'regularOpeningHours', 'reviews',
].join(',')

export class PlacesApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message)
  }
}

function key(): string {
  const value = env.googlePlacesApiKey()
  if (!value) throw new PlacesApiError('GOOGLE_PLACES_API_KEY is not set')
  return value
}

async function call<T>(path: string, init: RequestInit & { fieldMask?: string } = {}): Promise<T> {
  const { fieldMask, ...rest } = init
  let res: Response
  try {
    res = await fetch(`https://places.googleapis.com/v1${path}`, {
      ...rest,
      headers: { 'X-Goog-Api-Key': key(), 'Content-Type': 'application/json', ...(fieldMask ? { 'X-Goog-FieldMask': fieldMask } : {}), ...rest.headers },
      signal: AbortSignal.timeout(15_000),
    })
  } catch (error) {
    throw new PlacesApiError(error instanceof Error ? error.message : 'network error')
  }
  if (res.status === 429) {
    // One retry after a short wait; search results are a one-time lookup, not a batch job
    await new Promise((r) => setTimeout(r, 2000))
    res = await fetch(`https://places.googleapis.com/v1${path}`, { ...rest, headers: { 'X-Goog-Api-Key': key(), 'Content-Type': 'application/json', ...(fieldMask ? { 'X-Goog-FieldMask': fieldMask } : {}), ...rest.headers } })
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new PlacesApiError((body as { error?: { message?: string } } | null)?.error?.message ?? `Places ${res.status}`, res.status)
  return body as T
}

export interface PlaceCandidate {
  id: string
  displayName?: { text?: string }
  formattedAddress?: string
}

/** POST places:searchText — "<name>, <city>" style free text, same as the onboarding script. */
export async function searchPlaces(query: string): Promise<PlaceCandidate[]> {
  const result = await call<{ places?: PlaceCandidate[] }>('/places:searchText', {
    method: 'POST',
    fieldMask: 'places.id,places.displayName,places.formattedAddress',
    body: JSON.stringify({ textQuery: query }),
  })
  return result.places ?? []
}

/** GET places/{id} with the full field mask the draft needs. */
export async function getPlaceDetails(placeId: string): Promise<PlaceDetails> {
  return call<PlaceDetails>(`/places/${encodeURIComponent(placeId)}`, { fieldMask: FIELD_MASK })
}

export function placesConfigured(): boolean {
  return env.googlePlacesApiKey() !== null
}
