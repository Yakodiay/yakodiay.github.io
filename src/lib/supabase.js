import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';

export const configured =
  /^https:\/\//.test(SUPABASE_URL) && !!SUPABASE_KEY && !SUPABASE_KEY.startsWith('COLLEZ');

export const sb = configured ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;
