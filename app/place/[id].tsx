import { useLocalSearchParams } from 'expo-router';

import { isUuid } from '../../src/lib/ids';
import { NotAPlace, PlaceScreen } from '../../src/place/PlaceScreen';

export default function Place() {
  // From the link, so it can be anything.
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  // The key: nothing of one place may stay on another's page.
  return isUuid(id) ? <PlaceScreen key={id} id={id} /> : <NotAPlace />;
}
