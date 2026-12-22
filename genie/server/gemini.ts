import 'server-only';
import { createGoogle } from '@ai-sdk/google';

export const MODEL_ID = 'gemini-3.5-flash-lite';

// Resolve credentials at request time so builds and offline tests need no real key.
export function genieModel() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY is missing');
  if ((process.env.GEMINI_MODEL ?? MODEL_ID).trim() !== MODEL_ID) {
    throw new Error('Unsupported GEMINI_MODEL');
  }
  return createGoogle({
    apiKey,
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    fetch: (url, options) => fetch(url, { ...options, redirect: 'error', cache: 'no-store' }),
  }).generativeAI(MODEL_ID);
}
