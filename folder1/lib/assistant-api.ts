import { ApiError } from './api';
import { realApiBase } from './real-api';

async function errorFrom(response: Response): Promise<ApiError> {
  const payload = await response.json().catch(() => ({}));
  return new ApiError(payload.message || `Assistant request failed (${response.status}).`, response.status);
}

export async function askSaathi(message: string, locale: 'en' | 'hi', csrf: string) {
  const response = await fetch(`${realApiBase}/assistant/chat`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: JSON.stringify({ message, locale, external_processing_accepted: true }),
  });
  if (!response.ok) throw await errorFrom(response);
  return response.json() as Promise<{ reply: string; locale: 'en' | 'hi'; model: string }>;
}

export async function transcribeSaathi(file: File, language: 'auto' | 'en' | 'hi', csrf: string) {
  const form = new FormData();
  form.set('file', file);
  form.set('language', language);
  form.set('accepted_local_processing', 'true');
  const response = await fetch(`${realApiBase}/assistant/transcribe`, {
    method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': csrf }, body: form,
  });
  if (!response.ok) throw await errorFrom(response);
  return response.json() as Promise<{ transcript: string; language: string; audio_retained: false }>;
}

export async function speakSaathi(text: string, locale: 'en' | 'hi', csrf: string) {
  const response = await fetch(`${realApiBase}/assistant/speech`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: JSON.stringify({ text, locale }),
  });
  if (!response.ok) throw await errorFrom(response);
  return response.blob();
}
