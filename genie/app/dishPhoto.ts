// Sizes and offers share a photograph. Keep recipe qualifiers such as (Coastal).
export function dishPhoto(name: string) {
  const slug = name.trim()
    .replace(/\s*\((?:small|regular|large|special|combo)\)$/i, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `/food/dishes/${slug}.jpg`;
}
