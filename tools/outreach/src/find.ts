import type { Config } from './config.ts';
import type { Store } from './store.ts';
import type { Lang, Lead, Review } from './types.ts';
import { clean, normalizeUrl } from './util.ts';

/**
 * Google Places API (New) — Text Search. This is the official, paid API behind
 * Google Maps search; scraping maps.google.com instead breaks Google's terms.
 * https://developers.google.com/maps/documentation/places/web-service/text-search
 */
const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';

const BASE_FIELDS = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.googleMapsUri',
  'places.primaryType',
  'places.primaryTypeDisplayName',
  'places.regularOpeningHours.weekdayDescriptions',
  'places.businessStatus',
  'nextPageToken',
];

interface PlacesResponse {
  places?: Place[];
  nextPageToken?: string;
  error?: { message?: string; status?: string };
}

interface Place {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  primaryType?: string;
  primaryTypeDisplayName?: { text?: string };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  businessStatus?: string;
  reviews?: {
    rating?: number;
    text?: { text?: string };
    originalText?: { text?: string };
    authorAttribution?: { displayName?: string };
    relativePublishTimeDescription?: string;
  }[];
}

export interface FindOptions {
  limit: number;
  lang: Lang;
  region?: string;
  reviews: boolean;
}

export interface FindResult {
  added: Lead[];
  duplicates: number;
  closed: number;
  noWebsite: number;
}

export async function findBusinesses(
  query: string,
  opts: FindOptions,
  cfg: Config,
  store: Store,
): Promise<FindResult> {
  if (!cfg.googleKey) {
    throw new Error(
      'GOOGLE_MAPS_API_KEY is not set. Create one with the "Places API (New)" enabled, or add leads by hand with `outreach add <url>`.',
    );
  }
  const fields = opts.reviews ? [...BASE_FIELDS, 'places.reviews'] : BASE_FIELDS;
  const result: FindResult = { added: [], duplicates: 0, closed: 0, noWebsite: 0 };
  let pageToken: string | undefined;
  let seen = 0;

  do {
    const body: Record<string, unknown> = {
      textQuery: query,
      languageCode: opts.lang,
      pageSize: Math.min(20, opts.limit - seen),
    };
    if (opts.region) body.regionCode = opts.region;
    if (pageToken) body.pageToken = pageToken;

    const res = await fetch(ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': cfg.googleKey,
        'x-goog-fieldmask': fields.join(','),
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as PlacesResponse;
    if (!res.ok) {
      throw new Error(`Places API ${res.status}: ${json.error?.message ?? res.statusText}`);
    }

    for (const place of json.places ?? []) {
      seen++;
      if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') {
        result.closed++;
        continue;
      }
      const lead = placeToLead(place, query);
      if (store.findDuplicate(lead)) {
        result.duplicates++;
        continue;
      }
      if (lead.status === 'no_website') result.noWebsite++;
      result.added.push(store.add(lead));
    }
    pageToken = json.nextPageToken;
  } while (pageToken && seen < opts.limit);

  store.save();
  return result;
}

export function placeToLead(
  place: Place,
  query: string,
): Omit<Lead, 'id' | 'history' | 'createdAt' | 'updatedAt'> {
  let website: string | undefined;
  try {
    website = place.websiteUri ? normalizeUrl(place.websiteUri) : undefined;
  } catch {
    website = undefined;
  }
  // Profiles that only link to social media have no website to redesign.
  if (
    website &&
    /(?:facebook|instagram|linktr\.ee|wa\.me|tiktok|x\.com|twitter)\./i.test(website)
  ) {
    website = undefined;
  }
  const reviews: Review[] = (place.reviews ?? [])
    .map((r) => ({
      author: clean(r.authorAttribution?.displayName) || 'Google user',
      rating: r.rating ?? 5,
      text: clean(r.originalText?.text ?? r.text?.text),
      when: r.relativePublishTimeDescription,
    }))
    .filter((r) => r.text.length > 20 && r.rating >= 4);

  return {
    name: clean(place.displayName?.text) || 'Business',
    website,
    source: 'google_places',
    query,
    placeId: place.id,
    category: place.primaryTypeDisplayName?.text ?? place.primaryType,
    address: place.formattedAddress,
    phone: place.internationalPhoneNumber ?? place.nationalPhoneNumber,
    mapsUrl: place.googleMapsUri,
    rating: place.rating,
    reviewCount: place.userRatingCount,
    hours: place.regularOpeningHours?.weekdayDescriptions,
    reviews,
    status: website ? 'found' : 'no_website',
  };
}
