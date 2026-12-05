import { handleLocalApiRequest } from './localPosEngine.ts';

// In-memory session token store (never persisted to localStorage or sessionStorage)
let memoryToken: string | null = null;

// Automatically flips to true if hosted statically (e.g., Netlify) where /api/* returns HTML or is unreachable
let staticOfflineMode = false;

export function isStaticOfflineMode(): boolean {
  return staticOfflineMode;
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  if (staticOfflineMode) {
    return handleLocalApiRequest<T>(path, options);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }

  const apiBase = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
  const url = path.startsWith('http') ? path : `${apiBase}${path}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch {
    // Backend unreachable (offline or static deployment) -> route transparently through Supabase + local offline engine
    staticOfflineMode = true;
    return handleLocalApiRequest<T>(path, options);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const text = await response.text();

  // Static hosts (e.g., Netlify SPA redirect) return index.html (200 text/html) for /api/* routes
  const looksLikeHtml =
    contentType.includes('text/html') ||
    text.trimStart().startsWith('<!doctype') ||
    text.trimStart().startsWith('<html');

  if (looksLikeHtml || response.status === 404 && !contentType.includes('application/json')) {
    staticOfflineMode = true;
    return handleLocalApiRequest<T>(path, options);
  }

  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    if (!response.ok) {
      throw new Error(`Request failed (${response.status})`);
    }
    staticOfflineMode = true;
    return handleLocalApiRequest<T>(path, options);
  }

  if (!response.ok) {
    const errMsg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${response.status})`;
    throw new Error(errMsg);
  }

  return data as T;
}
