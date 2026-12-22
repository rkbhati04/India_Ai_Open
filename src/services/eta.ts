import type { Coordinates } from '../domain/cities.js';

const EARTH_RADIUS_KM = 6371;
const configuredSpeed = Number(process.env.MINUTES_PER_KM);
const MINUTES_PER_KM = Number.isFinite(configuredSpeed) && configuredSpeed > 0 ? configuredSpeed : 3;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle distance in kilometers using the Haversine formula.
 */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Delivery ETA = max dish prep_minutes + ceil(distanceKm * 3) (Decision D-009).
 */
export function calculateEtaMinutes(
  maxPrepMinutes: number,
  userCoords: Coordinates,
  restaurantCoords: Coordinates,
): { etaMinutes: number; distanceKm: number } {
  const distanceKm = haversineKm(userCoords, restaurantCoords);
  const travelMinutes = Math.ceil(distanceKm * MINUTES_PER_KM);
  return {
    etaMinutes: maxPrepMinutes + travelMinutes,
    distanceKm: Number(distanceKm.toFixed(2)),
  };
}
