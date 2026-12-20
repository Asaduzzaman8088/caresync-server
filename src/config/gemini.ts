import { GoogleGenAI } from '@google/genai';
import { env } from './env';
import { ApiError } from '../utils/ApiError';

let ai: GoogleGenAI | null = null;

export function isGeminiConfigured(): boolean {
  return Boolean(env.geminiApiKey);
}

export function getGemini(): GoogleGenAI {
  if (!env.geminiApiKey) {
    throw ApiError.serviceUnavailable(
      'AI_NOT_CONFIGURED',
      'AI assistant is not configured. Add GEMINI_API_KEY to the server environment.',
    );
  }
  if (!ai) {
    ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
  }
  return ai;
}
