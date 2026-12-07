const ADMIN_ENDPOINT = "https://ehwjvuhbimqakvzqbvvg.supabase.co/functions/v1/bens-admin";
const TOKEN_KEY = "bens_admin_token_v1";
const EMAIL_KEY = "bens_admin_email_v1";
export const ADMIN_UNAUTHORIZED_EVENT = "bens-admin-unauthorized";

type AdminError = { message: string } | null;

export function getAdminToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getAdminEmail(): string {
  try {
    return localStorage.getItem(EMAIL_KEY) || "";
  } catch {
    return "";
  }
}

function storeSession(token: string, email: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(EMAIL_KEY, email);
  } catch {
    // ignore
  }
}

export function clearAdminSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
  } catch {
    // ignore
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function adminCall(action: string, payload: Record<string, unknown> = {}): Promise<any> {
  const token = getAdminToken();
  const res = await fetch(ADMIN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "x-admin-token": token } : {}),
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && action !== "login" && action !== "change_password") {
    clearAdminSession();
    if (typeof window !== "undefined") window.dispatchEvent(new Event(ADMIN_UNAUTHORIZED_EVENT));
  }
  if (!res.ok) {
    return { data: null, error: { message: data?.error || `HTTP ${res.status}` }, count: null };
  }
  return data;
}

export async function adminLogin(email: string, password: string): Promise<{ ok: boolean; error?: string }> {
  const res = await adminCall("login", { email, password });
  if (res?.token) {
    storeSession(res.token, res.email);
    return { ok: true };
  }
  return { ok: false, error: res?.error?.message || res?.error || "No se pudo iniciar sesión" };
}

export async function adminValidateSession(): Promise<boolean> {
  if (!getAdminToken()) return false;
  const res = await adminCall("me");
  return Boolean(res?.email);
}

export async function adminLogout() {
  if (getAdminToken()) await adminCall("logout").catch(() => {});
  clearAdminSession();
}

export async function adminChangePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  const res = await adminCall("change_password", {
    current_password: currentPassword,
    new_password: newPassword,
  });
  if (res?.token) {
    storeSession(res.token, res.email);
    return { ok: true };
  }
  return { ok: false, error: res?.error?.message || "No se pudo cambiar la contraseña" };
}

export async function adminUploadImage(file: {
  filename: string;
  content_type: string;
  base64: string;
}): Promise<{ url?: string; path?: string; error?: string }> {
  const res = await adminCall("upload_image", file);
  if (res?.url) return { url: res.url, path: res.path };
  return { error: res?.error?.message || res?.error || "No se pudo subir la imagen" };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbResult = { data: any; error: AdminError; count: number | null };

class AdminQuery implements PromiseLike<DbResult> {
  private payload: Record<string, unknown> & {
    filters: { col: string; op: string; value: unknown }[];
    order: { col: string; ascending?: boolean; nullsFirst?: boolean }[];
  };

  constructor(table: string) {
    this.payload = { table, op: "select", columns: "*", filters: [], order: [] };
  }

  select(columns = "*", opts?: { count?: "exact"; head?: boolean }) {
    if (this.payload.op !== "update" && this.payload.op !== "insert") this.payload.op = "select";
    this.payload.columns = columns;
    if (opts?.count) this.payload.count = opts.count;
    if (opts?.head) this.payload.head = true;
    return this;
  }

  insert(values: Record<string, unknown>) {
    this.payload.op = "insert";
    this.payload.values = values;
    return this;
  }

  update(values: Record<string, unknown>) {
    this.payload.op = "update";
    this.payload.values = values;
    return this;
  }

  private filter(op: string, col: string, value: unknown) {
    this.payload.filters.push({ col, op, value });
    return this;
  }
  eq(col: string, value: unknown) {
    return this.filter("eq", col, value);
  }
  neq(col: string, value: unknown) {
    return this.filter("neq", col, value);
  }
  gte(col: string, value: unknown) {
    return this.filter("gte", col, value);
  }
  lte(col: string, value: unknown) {
    return this.filter("lte", col, value);
  }
  in(col: string, value: unknown[]) {
    return this.filter("in", col, value);
  }

  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.payload.order.push({ col, ascending: opts?.ascending, nullsFirst: opts?.nullsFirst });
    return this;
  }
  range(from: number, to: number) {
    this.payload.range = [from, to];
    return this;
  }
  limit(n: number) {
    this.payload.limit = n;
    return this;
  }
  single() {
    this.payload.single = "single";
    return this;
  }
  maybeSingle() {
    this.payload.single = "maybe";
    return this;
  }

  then<TResult1 = DbResult, TResult2 = never>(
    onfulfilled?: ((value: DbResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return adminCall("db", this.payload)
      .then((r) => ({ data: r?.data ?? null, error: r?.error ?? null, count: r?.count ?? null }))
      .then(onfulfilled, onrejected);
  }
}

export const adminDb = {
  from: (table: string) => new AdminQuery(table),
  rpc: async (fn: string, args: Record<string, unknown> = {}) => {
    const r = await adminCall("rpc", { fn, args });
    return { data: r?.data ?? null, error: r?.error ?? null };
  },
  functions: {
    invoke: async (fn: string, opts?: { method?: string; body?: unknown }) => {
      const r = await adminCall("invoke", { fn, body: opts?.body ?? {} });
      return { data: r?.data ?? null, error: r?.error ?? null };
    },
  },
};
