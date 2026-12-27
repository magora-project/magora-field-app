import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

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

// On a phone the refresh timer must be paused by hand while the app is away. On
// web supabase-js does it with the page's visibility, and these calls would stop that.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
