function activeTokenKey(): string {
  if (typeof window === "undefined") return "sf_access_token";
  const path = window.location.pathname;
  if (path === "/it" || path.startsWith("/it/")) {
    return "am_it_access_token";
  }
  if (path === "/admin" || path.startsWith("/admin/")) {
    return "am_admin_access_token";
  }
  if (path === "/owner" || path.startsWith("/owner/")) {
    return "am_owner_access_token";
  }
  return "sf_access_token";
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(activeTokenKey());
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  const key = activeTokenKey();
  if (token) {
    sessionStorage.setItem(key, token);
  } else {
    sessionStorage.removeItem(key);
  }
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(path, { ...options, headers });
  const text = await resp.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }

  if (!resp.ok) {
    const detail = data?.detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail?.message || JSON.stringify(detail) || `Request failed (${resp.status})`;
    const err = new Error(message) as Error & { status?: number; code?: string; payload?: any };
    err.status = resp.status;
    err.code = detail?.code;
    err.payload = detail;
    throw err;
  }
  return data as T;
}
