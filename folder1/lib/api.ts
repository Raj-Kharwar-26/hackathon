export class ApiError extends Error {
  constructor(message: string, public status: number, public details: string[] = []) {
    super(message);
  }
}

export const apiBase = '/api/v1';

export async function request<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    csrf?: string;
    baseUrl?: string;
    credentials?: RequestCredentials;
  } = {}
): Promise<T> {
  const base = options.baseUrl || apiBase;
  const response = await fetch(`${base}/${path}`, {
    method: options.method || 'GET',
    credentials: options.credentials || 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.csrf ? { 'X-CSRF-Token': options.csrf } : {}),
      ...(options.method ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 404) {
        throw new ApiError(
          'Backend service unavailable or endpoint not found. Please ensure the backend is running on http://127.0.0.1:8000.',
          404
        );
      }
      throw new ApiError(`Server error (${response.status}): ${text.slice(0, 100)}`, response.status);
    }
    throw new ApiError('Unexpected non-JSON response from server.', response.status);
  }

  const data = await response.json();
  if (!response.ok) {
    const details = Array.isArray(data.errors) ? data.errors : Object.entries(data.field_errors || {})
      .map(([field, reason]) => `${field.replace(/^body\./, '')}: ${reason}`);
    throw new ApiError(data.message || 'Unable to complete this request.', response.status, details);
  }
  return data;
}

