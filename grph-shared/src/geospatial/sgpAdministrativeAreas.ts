import { sgPostalDistrict } from 'agentic-geo/postal-districts'

export type SgDerivedAdministrativeAreas = {
  countryCode: 'SGP'
  city: string
  postalCode: string
  postalSector: string
  postalDistrict: string
  /** The official planning area at the place's coordinates. A postcode cannot supply it. */
  planningArea?: string
}

const coerceSgPostcode = (raw: unknown): string => {
  const digits = String(raw || '').replace(/[^0-9]/g, '')
  return digits.length === 6 ? digits : ''
}

/** Derives postal fields from the postcode through Geo's published table. An unlisted sector derives nothing. */
export const deriveSgAdministrativeAreasFromAddress = (args: {
  postcode?: unknown
  city?: unknown
  countryCode?: unknown
}): SgDerivedAdministrativeAreas | null => {
  const countryCode = String(args.countryCode || '').trim().toUpperCase()
  if (countryCode && countryCode !== 'SGP') return null
  const postalCode = coerceSgPostcode(args.postcode)
  const postal = sgPostalDistrict(postalCode)
  if (!postal) return null
  return {
    countryCode: 'SGP',
    city: String(args.city || '').trim() || 'Singapore City',
    postalCode,
    postalSector: postal.sector,
    postalDistrict: postal.district,
  }
}
