import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { getConfig } from './config';

const { supabaseUrl, anonKey } = getConfig();

export const supabase: SupabaseClient = createClient(supabaseUrl, anonKey, {
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    // Sign-in is by emailed code, so no session ever arrives in a URL.
    detectSessionInUrl: false,
  },
});
