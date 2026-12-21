export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export type City = (typeof CITIES)[number];

export interface Coordinates {
  readonly lat: number;
  readonly lng: number;
}

/**
 * Mean restaurant coordinates per city from dataset/twiggy_genie_v1/restaurants.json.
 * Used as fallback when a user has no explicit coordinates (Decision D-009).
 */
export const CITY_CENTERS: Readonly<Record<City, Coordinates>> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Pune: { lat: 18.51159, lng: 73.87447 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
};

export class UnsupportedCityError extends Error {
  constructor(city: string) {
    super(
      `Unsupported city "${city}". Supported cities: ${CITIES.join(', ')}.`,
    );
    this.name = 'UnsupportedCityError';
  }
}

export function normalizeCity(input: string): City {
  const trimmed = input.trim().toLowerCase();
  const match = CITIES.find((c) => c.toLowerCase() === trimmed);
  if (!match) {
    throw new UnsupportedCityError(input);
  }
  return match;
}

export function resolveCoordinates(
  city: City,
  lat?: number,
  lng?: number,
): Coordinates {
  if (typeof lat === 'number' && typeof lng === 'number') {
    return { lat, lng };
  }
  return CITY_CENTERS[city];
}
