// The app's one Supabase client. Importing this module throws ConfigError when
// the build's configuration is missing or refused (src/lib/config.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { getConfig } from './config';

const { supabaseUrl, anonKey } = getConfig();

export const supabase: SupabaseClient = createClient(supabaseUrl, anonKey, {
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    // Sign-in is by emailed code (spec §3), so no session ever arrives in a URL.
    detectSessionInUrl: false,
  },
});
