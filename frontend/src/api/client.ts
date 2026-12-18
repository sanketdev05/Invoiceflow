let csrfTokenPromise: Promise<string> | undefined;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function getCsrfToken(): Promise<string> {
  if (!csrfTokenPromise) {
    csrfTokenPromise = fetch("/api/auth/csrf", { credentials: "include" })
      .then(async (res) => {
        const text = await res.text();
        let data: { csrfToken?: string; message?: string } | null = null;
        if (text) {
          try {
            data = JSON.parse(text) as { csrfToken?: string; message?: string };
          } catch {
            data = null;
          }
        }
        if (!res.ok) throw new Error(data?.message || "Could not initialize request security");
        if (!data?.csrfToken) throw new Error("Could not initialize request security");
        return data.csrfToken;
      })
      .catch((error) => {
        csrfTokenPromise = undefined;
        throw error;
      });
  }
  return csrfTokenPromise;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const csrfToken = ["POST", "PUT", "PATCH", "DELETE"].includes(method)
    ? await getCsrfToken()
    : undefined;
  const res = await fetch(path, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...(options.headers || {})
    }
  });

  const text = await res.text();
  let data: { message?: string } | null = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message = data?.message || `Request failed: ${res.status}`;
    if (res.status === 403 && message.includes("CSRF")) {
      csrfTokenPromise = undefined;
    }
    throw new ApiError(message, res.status);
  }
  return data as T;
}
