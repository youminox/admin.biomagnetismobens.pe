import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/**
 * bens-admin — backend seguro del panel admin de admin.biomagnetismobens.pe
 * Replica exactamente el modelo de seguridad de cl-admin (charlielingan.com):
 * - Verificación bcrypt en PostgreSQL (public.bens_admin_users)
 * - Token aleatorio de 32 bytes cuyo SHA-256 se guarda en public.bens_admin_sessions (12h)
 * - Rate limiting por IP (8 intentos fallidos / 15 min)
 * - Lista blanca estricta de tablas, operaciones, RPCs y funciones
 */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const ALLOWED_ORIGINS = [
  "https://admin.biomagnetismobens.pe",
  "https://adminbiomagnetismobenspe.vercel.app",
  "http://localhost:3000",
];
const SESSION_HOURS = 12;
const MAX_FAILED_LOGINS = 8;
const FAILED_WINDOW_MIN = 15;
const ALLOWED_AI_MODELS = ["gpt-4o-mini", "gpt-4.1-nano", "gpt-4.1-mini"];

type Op = "select" | "update" | "insert";
const TABLES: Record<string, Op[]> = {
  bens_prospectos: ["select", "insert", "update"],
  bens_email_log: ["select"],
  bens_send_queue: ["select", "update"],
  bens_email_templates: ["select", "update"],
};

const RPCS = ["bens_sent_today", "bens_pending_prospectos"];
const INVOKES = ["send-bens-prospecting-email", "process-bens-prospecting-queue"];

const IDENT = /^[a-z_][a-z0-9_]*$/;
const SELECT_COLS = /^[a-z0-9_,\s*]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (/^https:\/\/adminbiomagnetismobenspe[a-z0-9-]*\.vercel\.app$/.test(origin)) return true;
  return false;
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": isAllowedOrigin(origin) ? origin : ALLOWED_ORIGINS[0],
    Vary: "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
}

async function createSession(email: string, req: Request) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600 * 1000).toISOString();
  await supabase.from("bens_admin_sessions").insert({
    token_hash: await sha256Hex(token),
    email,
    expires_at: expiresAt,
    ip: clientIp(req),
    user_agent: (req.headers.get("user-agent") || "").slice(0, 300),
  });
  return { token, email, expires_at: expiresAt };
}

async function requireSession(req: Request): Promise<{ email: string; tokenHash: string } | null> {
  const token = req.headers.get("x-admin-token") || "";
  if (token.length < 20) return null;
  const tokenHash = await sha256Hex(token);
  const { data } = await supabase
    .from("bens_admin_sessions")
    .select("email, expires_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (!data || new Date(data.expires_at).getTime() < Date.now()) return null;
  await supabase.from("bens_admin_sessions").update({ last_used_at: new Date().toISOString() }).eq("token_hash", tokenHash);
  return { email: data.email, tokenHash };
}

function sanitizeQueueUpdate(values: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  if ("active" in values) out.active = values.active === true;
  if ("daily_limit" in values) {
    const n = Math.round(Number(values.daily_limit));
    if (!Number.isFinite(n) || n < 1 || n > 20) throw new Error("daily_limit debe estar entre 1 y 20");
    out.daily_limit = n;
  }
  if ("hora_inicio" in values) {
    const h = Math.round(Number(values.hora_inicio));
    if (h >= 0 && h <= 22) out.hora_inicio = h;
  }
  if ("hora_fin" in values) {
    const h = Math.round(Number(values.hora_fin));
    if (h >= 1 && h <= 23) out.hora_fin = h;
  }
  if ("solo_laborables" in values) out.solo_laborables = values.solo_laborables === true;
  if ("enviar_lima" in values) out.enviar_lima = values.enviar_lima === true;
  if ("enviar_provincias" in values) out.enviar_provincias = values.enviar_provincias === true;
  if ("solo_distritos_prioritarios" in values) out.solo_distritos_prioritarios = values.solo_distritos_prioritarios === true;
  if ("active_template_id" in values) out.active_template_id = String(values.active_template_id || "integral").slice(0, 50);
  if ("cc_emails" in values) {
    const arr = Array.isArray(values.cc_emails) ? values.cc_emails : [];
    out.cc_emails = Array.from(
      new Set(
        arr
          .map((e) => String(e || "").trim().toLowerCase())
          .filter((e) => EMAIL_RE.test(e))
      )
    ).slice(0, 10);
  }
  if ("ia_enabled" in values) out.ia_enabled = values.ia_enabled === true;
  if ("ai_model" in values) {
    const m = String(values.ai_model || "");
    if (!ALLOWED_AI_MODELS.includes(m)) throw new Error("Modelo IA no permitido");
    out.ai_model = m;
  }
  if ("ia_custom_hint" in values) out.ia_custom_hint = String(values.ia_custom_hint || "").slice(0, 400);
  for (const key of ["prioridad_ciudades", "prioridad_distritos", "prioridad_categorias"] as const) {
    if (key in values) {
      const arr = Array.isArray(values[key]) ? (values[key] as unknown[]) : [];
      out[key] = arr.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 40);
    }
  }
  for (const key of ["filtro_ciudad", "filtro_distrito", "filtro_categoria"] as const) {
    if (key in values) {
      out[key] = values[key] === null ? null : String(values[key]).slice(0, 120);
    }
  }
  for (const key of ["started_at", "stopped_at", "finished_at"] as const) {
    if (key in values) out[key] = values[key] === null ? null : String(values[key]);
  }
  if ("last_message" in values) out.last_message = values.last_message === null ? null : String(values.last_message).slice(0, 500);
  out.updated_at = new Date().toISOString();
  return out;
}

function sanitizeTemplateImages(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  const allowedPos = ["top", "middle", "bottom", "inline"];
  return raw
    .slice(0, 8)
    .map((item, idx) => {
      const obj = (item || {}) as Record<string, unknown>;
      const url = String(obj.url || "").trim();
      if (!url.startsWith("https://")) return null;
      const linkRaw = String(obj.link_url || "").trim();
      const link_url = linkRaw && /^https?:\/\//i.test(linkRaw) ? linkRaw.slice(0, 300) : "";
      const pos = allowedPos.includes(String(obj.position)) ? String(obj.position) : "bottom";
      const wNum = Math.round(Number(obj.width || 540));
      const width = Number.isFinite(wNum) ? Math.min(600, Math.max(120, wNum)) : 540;
      return {
        id: String(obj.id || `img_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || `img_${idx + 1}`,
        url: url.slice(0, 500),
        alt: String(obj.alt || "Biomagnetismo Bens").trim().slice(0, 160),
        link_url,
        position: pos,
        width,
      };
    })
    .filter(Boolean);
}

function sanitizeTemplateUpdate(values: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  if ("nombre" in values) out.nombre = String(values.nombre || "").trim().slice(0, 150);
  if ("descripcion" in values) out.descripcion = String(values.descripcion || "").trim().slice(0, 300);
  if ("asunto_base" in values) out.asunto_base = String(values.asunto_base || "").trim().slice(0, 220);
  if ("cuerpo_base" in values) out.cuerpo_base = String(values.cuerpo_base || "").trim().slice(0, 5000);
  if ("firma_html" in values) out.firma_html = String(values.firma_html || "").trim().slice(0, 3000);
  if ("imagenes" in values) out.imagenes = sanitizeTemplateImages(values.imagenes);
  if (!Object.keys(out).length) throw new Error("Nada que actualizar en plantilla");
  out.updated_at = new Date().toISOString();
  return out;
}

function sanitizeProspectoWrite(values: Record<string, unknown>, isInsert: boolean) {
  const out: Record<string, unknown> = {};
  if (isInsert || "empresa" in values) {
    const emp = String(values.empresa || "").trim();
    if (!emp) throw new Error("Empresa requerida");
    out.empresa = emp.slice(0, 200);
  }
  if (isInsert || "email" in values) {
    const email = String(values.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new Error("Email inválido");
    out.email = email.slice(0, 180);
  }
  if ("ciudad" in values || isInsert) out.ciudad = String(values.ciudad || "Lima").trim().slice(0, 80);
  if ("distrito" in values || isInsert) out.distrito = String(values.distrito || "").trim().slice(0, 100);
  if ("categoria" in values || isInsert) out.categoria = String(values.categoria || "Servicios Corporativos").trim().slice(0, 100);
  if ("contacto_nombre" in values) out.contacto_nombre = values.contacto_nombre ? String(values.contacto_nombre).trim().slice(0, 120) : null;
  if ("contacto_cargo" in values) out.contacto_cargo = values.contacto_cargo ? String(values.contacto_cargo).trim().slice(0, 120) : null;
  if ("sitio_web" in values) out.sitio_web = values.sitio_web ? String(values.sitio_web).trim().slice(0, 250) : null;
  if ("telefono" in values) out.telefono = values.telefono ? String(values.telefono).trim().slice(0, 60) : null;
  if ("notas" in values) out.notas = values.notas ? String(values.notas).trim().slice(0, 500) : null;
  if ("activo" in values) out.activo = values.activo === true;
  return out;
}

async function runDb(payload: Record<string, unknown>) {
  const table = String(payload.table || "");
  const opRaw = String(payload.op || "select");
  const op: Op = opRaw === "update" ? "update" : opRaw === "insert" ? "insert" : "select";
  if (!TABLES[table] || !TABLES[table].includes(op)) {
    throw new Error(`Operación no permitida: ${op} ${table}`);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query: any;
  if (op === "select") {
    const columns = String(payload.columns || "*");
    if (!SELECT_COLS.test(columns)) throw new Error("Columnas inválidas");
    const opts: Record<string, unknown> = {};
    if (payload.count === "exact") opts.count = "exact";
    if (payload.head) opts.head = true;
    query = supabase.from(table).select(columns, opts);
  } else if (op === "insert") {
    let values = (payload.values || {}) as Record<string, unknown>;
    if (table === "bens_prospectos") values = sanitizeProspectoWrite(values, true);
    query = supabase.from(table).insert(values).select();
  } else {
    let values = (payload.values || {}) as Record<string, unknown>;
    if (table === "bens_send_queue") values = sanitizeQueueUpdate(values);
    else if (table === "bens_email_templates") values = sanitizeTemplateUpdate(values);
    else if (table === "bens_prospectos") values = sanitizeProspectoWrite(values, false);
    query = supabase.from(table).update(values);
  }

  if (op !== "insert") {
    for (const f of Array.isArray(payload.filters) ? payload.filters : []) {
      if (!IDENT.test(String(f.col))) throw new Error("Filtro inválido");
      const fn = String(f.op);
      if (!["eq", "neq", "gte", "lte", "gt", "lt", "in", "is"].includes(fn)) throw new Error("Operador inválido");
      query = query[fn](f.col, f.value);
    }
    if (op === "update" && !(Array.isArray(payload.filters) && payload.filters.length)) {
      throw new Error("Update sin filtro no permitido");
    }
    for (const o of Array.isArray(payload.order) ? payload.order : []) {
      if (!IDENT.test(String(o.col))) throw new Error("Orden inválido");
      query = query.order(o.col, { ascending: o.ascending !== false, nullsFirst: o.nullsFirst });
    }
    if (Array.isArray(payload.range) && payload.range.length === 2) {
      query = query.range(Number(payload.range[0]), Math.min(Number(payload.range[1]), Number(payload.range[0]) + 999));
    } else if (payload.limit) {
      query = query.limit(Math.min(Number(payload.limit) || 100, 2000));
    }
    if (payload.single === "single") query = query.single();
    else if (payload.single === "maybe") query = query.maybeSingle();
  }

  const { data, error, count } = await query;
  return { data: data ?? null, error: error ? { message: error.message } : null, count: count ?? null };
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");

    if (action === "login") {
      const ip = clientIp(req);
      const since = new Date(Date.now() - FAILED_WINDOW_MIN * 60 * 1000).toISOString();
      const { count: failed } = await supabase
        .from("bens_admin_login_attempts")
        .select("id", { count: "exact", head: true })
        .eq("ip", ip)
        .eq("success", false)
        .gte("created_at", since);
      if ((failed || 0) >= MAX_FAILED_LOGINS) {
        return json({ error: "Demasiados intentos. Espera 15 minutos." }, 429);
      }
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const { data: ok } = await supabase.rpc("bens_admin_verify_password", { p_email: email, p_password: password });
      await supabase.from("bens_admin_login_attempts").insert({ ip, email: email.slice(0, 120), success: !!ok });
      if (!ok) return json({ error: "Credenciales incorrectas" }, 401);
      return json(await createSession(email, req));
    }

    const session = await requireSession(req);
    if (!session) return json({ error: "Sesión inválida o expirada" }, 401);

    switch (action) {
      case "me":
        return json({ email: session.email });
      case "logout":
        await supabase.from("bens_admin_sessions").delete().eq("token_hash", session.tokenHash);
        return json({ success: true });
      case "change_password": {
        const current = String(body.current_password || "");
        const next = String(body.new_password || "");
        if (next.length < 8) return json({ error: "La nueva contraseña debe tener al menos 8 caracteres" }, 400);
        const { data: ok } = await supabase.rpc("bens_admin_verify_password", { p_email: session.email, p_password: current });
        if (!ok) return json({ error: "La contraseña actual no es correcta" }, 401);
        const { error } = await supabase.rpc("bens_admin_set_password", { p_email: session.email, p_password: next });
        if (error) return json({ error: error.message }, 400);
        return json(await createSession(session.email, req));
      }
      case "upload_image": {
        const filename = String(body.filename || "imagen.jpg");
        const contentType = String(body.content_type || "").toLowerCase();
        const base64 = String(body.base64 || "");
        const ALLOWED_MIMES: Record<string, string> = {
          "image/jpeg": "jpg",
          "image/png": "png",
          "image/webp": "webp",
          "image/gif": "gif",
        };
        const ext = ALLOWED_MIMES[contentType];
        if (!ext) return json({ error: "Formato no permitido. Usa JPG, PNG, WebP o GIF." }, 400);
        if (!base64 || base64.length > 5_600_000) {
          return json({ error: "Imagen vacía o supera el límite de 4 MB." }, 400);
        }
        const rawB64 = base64.includes(",") ? base64.split(",").pop() || "" : base64;
        const bin = atob(rawB64);
        if (bin.length > 4 * 1024 * 1024) {
          return json({ error: "La imagen supera los 4 MB." }, 400);
        }
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const cleanBase = filename
          .replace(/\.[^.]+$/, "")
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 40) || "foto";
        const objectPath = `bens-email/${Date.now()}-${cleanBase}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("content-images")
          .upload(objectPath, bytes, { contentType, upsert: false });
        if (upErr) return json({ error: `Error al subir imagen: ${upErr.message}` }, 500);
        const { data: pub } = supabase.storage.from("content-images").getPublicUrl(objectPath);
        return json({ url: pub.publicUrl, path: objectPath });
      }
      case "bulk_insert_prospectos": {
        const rawRows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
        const cleanRows: Record<string, unknown>[] = [];
        for (const row of rawRows) {
          try {
            cleanRows.push(sanitizeProspectoWrite((row || {}) as Record<string, unknown>, true));
          } catch {
            // ignorar fila inválida
          }
        }
        if (cleanRows.length === 0) return json({ submitted: 0, error: null });
        const { error } = await supabase
          .from("bens_prospectos")
          .upsert(cleanRows, { onConflict: "email_norm", ignoreDuplicates: true });
        return json({ submitted: cleanRows.length, error: error?.message || null }, error ? 500 : 200);
      }
      case "db":
        return json(await runDb(body));
      case "rpc": {
        const fn = String(body.fn || "");
        if (!RPCS.includes(fn)) return json({ error: "RPC no permitida" }, 403);
        const { data, error } = await supabase.rpc(fn, body.args || {});
        return json({ data, error: error ? { message: error.message } : null });
      }
      case "invoke": {
        const fn = String(body.fn || "");
        if (!INVOKES.includes(fn)) return json({ error: "Función no permitida" }, 403);
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        };
        if (fn === "process-bens-prospecting-queue") {
          const { data: s } = await supabase
            .from("internal_secrets")
            .select("value")
            .eq("name", "bens_cron_secret")
            .maybeSingle();
          if (s?.value) headers["x-cron-secret"] = s.value;
        }
        const res = await fetch(`${SUPABASE_URL}/functions/v1/${fn}`, {
          method: "POST",
          headers,
          body: JSON.stringify(body.body || {}),
        });
        const data = await res.json().catch(() => ({}));
        return json({ data, error: res.ok ? null : { message: data?.error || `HTTP ${res.status}` } });
      }
      default:
        return json({ error: "Acción desconocida" }, 400);
    }
  } catch (err) {
    console.error("bens-admin error:", err);
    return json({ error: (err as Error)?.message || "Error interno" }, 500);
  }
});
