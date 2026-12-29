// Copied from the portal (src/lib/confidence.js, src/lib/hiddenSpecies.js), so
// the app shows and sends the species the portal would.

export type HeardSpecies = { common_name: string; scientific_name: string; confidence: number };

/** Species below this BirdNET confidence are stored but never shown. */
export const MIN_CONFIDENCE = 0.3;

const HIDDEN_KEYWORDS = [
  'Katydid', 'Cricket', 'Grasshopper', 'Cicada',
  'Human', 'Engine', 'Siren', 'Fireworks', 'Power tools', 'Gunshot',
  'Dog', 'Wolf', 'Coyote',
];

/** Insects, human sounds and dogs: labels the portal logs but does not surface. */
export function isHiddenSpecies(name: string | null | undefined): boolean {
  return Boolean(name) && HIDDEN_KEYWORDS.some((keyword) => name!.includes(keyword));
}
