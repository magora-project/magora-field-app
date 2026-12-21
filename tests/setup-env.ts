// Loads `.env.local` into process.env for Jest, when the file exists.
// `scripts/cloud-session-start.sh` writes it from the local stack; without the
// stack it is absent and this does nothing, so `npm test` never needs a backend.
import fs from 'fs';
import path from 'path';
import { config } from 'dotenv';

const envFile = path.resolve(__dirname, '..', '.env.local');

// `override`: the file's values replace any already in the environment, so a
// variable inherited from the shell (another local Supabase's URL or key)
// cannot redirect the contract tests' cleanup away from the stack the start
// script prepared.
export function loadLocalEnv(file: string = envFile): void {
  if (fs.existsSync(file)) {
    config({ path: file, quiet: true, override: true });
  }
}

loadLocalEnv();
