import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") || "";

const FROM_EMAIL = "Biomagnetismo Bens <info@biomagnetismobens.pe>";
const REPLY_TO = "info@biomagnetismobens.pe";
const ALLOWED_AI_MODELS = ["gpt-4o-mini", "gpt-4.1-nano", "gpt-4.1-mini"];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface Prospecto {
  id: string;
  empresa: string;
  email: string;
  ciudad: string;
  distrito: string;
  categoria: string;
  contacto_nombre: string | null;
  contacto_cargo: string | null;
}

interface TemplateImage {
  id: string;
  url: string;
  alt: string;
  link_url: string;
  position: "top" | "middle" | "bottom" | "inline";
  width: number;
}

interface TemplateRow {
  id: string;
  nombre: string;
  asunto_base: string;
  cuerpo_base: string;
  firma_html: string;
  imagenes: TemplateImage[];
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toTitleCaseEs(str: string): string {
  const lowerWords = new Set(["de", "del", "la", "las", "los", "y", "e"]);
  return str
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .map((word, idx) => {
      const low = word.toLowerCase();
      if (idx > 0 && lowerWords.has(low)) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    })
    .join(" ");
}

function formatContactName(raw: string | null | undefined): string {
  const clean = (raw || "").trim();
  if (!clean) return "";
  if (clean.includes(",")) {
    const [apellidos, ...rest] = clean.split(",");
    const nombres = rest.join(" ").trim();
    const full = nombres ? `${nombres} ${apellidos.trim()}` : apellidos.trim();
    return toTitleCaseEs(full);
  }
  if (clean === clean.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(clean)) {
    return toTitleCaseEs(clean);
  }
  return clean.replace(/\s+/g, " ");
}

function interpolateText(raw: string, p: Prospecto): string {
  const formattedName = formatContactName(p.contacto_nombre);
  const saludo = formattedName
    ? `Estimado/a ${formattedName}`
    : `Estimado equipo de ${p.empresa}`;
  const ubicacion = p.distrito?.trim()
    ? ` en ${p.distrito.trim()}`
    : p.ciudad?.trim()
      ? ` en ${p.ciudad.trim()}`
      : "";

  return raw
    .replace(/\{\{\s*saludo\s*\}\}/gi, saludo)
    .replace(/\{\{\s*empresa\s*\}\}/gi, p.empresa || "su empresa")
    .replace(/\{\{\s*contacto\s*\}\}/gi, formattedName || `equipo de ${p.empresa}`)
    .replace(/\{\{\s*distrito\s*\}\}/gi, p.distrito?.trim() || p.ciudad?.trim() || "su localidad")
    .replace(/\{\{\s*ciudad\s*\}\}/gi, p.ciudad?.trim() || "Perú")
    .replace(/\{\{\s*categoria\s*\}\}/gi, p.categoria?.trim() || "su sector")
    .replace(/\{\{\s*ubicacion\s*\}\}/gi, ubicacion);
}

function linkifyHtml(escaped: string): string {
  return escaped.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" style="color:#0284c7;text-decoration:underline;font-weight:600;">$1</a>'
  );
}

function renderImageHtml(img: TemplateImage): string {
  const w = Math.min(600, Math.max(120, Math.round(Number(img.width || 540))));
  const alt = escapeHtml(img.alt || "Biomagnetismo Bens");
  const imgTag = `<img src="${escapeHtml(img.url)}" alt="${alt}" width="${w}" style="display:block;margin:0 auto;width:100%;max-width:${w}px;height:auto;border-radius:10px;border:0;" />`;
  const inner = img.link_url && /^https?:\/\//i.test(img.link_url)
    ? `<a href="${escapeHtml(img.link_url)}" target="_blank" style="text-decoration:none;">${imgTag}</a>`
    : imgTag;
  return `<div style="margin:16px 0;text-align:center;">${inner}</div>`;
}

function buildHtmlDocument(paragraphs: string[], firmaHtml: string, images: TemplateImage[] = []): string {
  const validImages = (images || []).filter((i) => i && typeof i.url === "string" && i.url.startsWith("https://"));
  const topBlocks = validImages.filter((i) => i.position === "top").map(renderImageHtml);
  const midBlocks = validImages.filter((i) => i.position === "middle").map(renderImageHtml);
  const botBlocks = validImages.filter((i) => i.position === "bottom").map(renderImageHtml);

  const inlineMap = new Map<string, TemplateImage>();
  validImages.forEach((img, idx) => {
    inlineMap.set(`{{imagen_${idx + 1}}}`, img);
    if (img.id) inlineMap.set(`{{${img.id}}}`, img);
  });

  const middleInsertIdx = paragraphs.length > 1 ? 1 : 0;
  const rendered: string[] = [...topBlocks];

  paragraphs.forEach((para, idx) => {
    const trimmed = para.trim();
    const directImg = inlineMap.get(trimmed);
    if (directImg) {
      rendered.push(renderImageHtml(directImg));
    } else {
      let safe = linkifyHtml(escapeHtml(para)).replace(/\n/g, "<br>");
      for (const [marker, img] of inlineMap.entries()) {
        const escMarker = escapeHtml(marker);
        if (safe.includes(escMarker)) {
          safe = safe.split(escMarker).join(renderImageHtml(img));
        }
      }
      rendered.push(`<p style="margin:0 0 15px;">${safe}</p>`);
    }
    if (idx === middleInsertIdx && midBlocks.length > 0) {
      rendered.push(...midBlocks);
    }
  });

  rendered.push(...botBlocks);
  const bodyBlocks = rendered.join("\n    ");

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:24px 16px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;font-size:15px;line-height:1.65;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:14px;padding:28px 28px 24px;border:1px solid #e2e8f0;">
    ${bodyBlocks}
    ${firmaHtml}
  </div>
</body>
</html>`;
}

function buildPlainText(paragraphs: string[]): string {
  return (
    paragraphs.join("\n\n") +
    `\n\n---\nBencio Lingán — Terapeuta en Biomagnetismo\nBiomagnetismo Bens\nConsultorio: Av. Encalada, frente al C.C. El Polo — Santiago de Surco (Estacionamiento interno)\nWeb y Reservas: https://biomagnetismobens.pe\nCorreo: info@biomagnetismobens.pe\nNota: El biomagnetismo es una práctica complementaria orientada al bienestar y no sustituye la evaluación ni los tratamientos indicados por profesionales de salud.`
  );
}

function computeAiCost(model: string, promptTokens: number, completionTokens: number): number {
  if (model === "gpt-4.1-nano") {
    return Number((promptTokens * 0.0000001 + completionTokens * 0.0000004).toFixed(6));
  }
  if (model === "gpt-4.1-mini") {
    return Number((promptTokens * 0.0000004 + completionTokens * 0.0000016).toFixed(6));
  }
  return Number((promptTokens * 0.00000015 + completionTokens * 0.0000006).toFixed(6));
}

async function adaptWithOpenAI(params: {
  model: string;
  prospecto: Prospecto;
  baseSubject: string;
  baseParagraphs: string[];
  customHint: string;
}): Promise<{
  subject: string;
  paragraphs: string[];
  iaUsed: boolean;
  tokens: number;
  costUsd: number;
  aiError?: string;
}> {
  if (!OPENAI_API_KEY) {
    return {
      subject: params.baseSubject,
      paragraphs: params.baseParagraphs,
      iaUsed: false,
      tokens: 0,
      costUsd: 0,
      aiError: "OPENAI_API_KEY no configurada",
    };
  }

  const model = ALLOWED_AI_MODELS.includes(params.model) ? params.model : "gpt-4o-mini";

  const systemPrompt = `Eres un asistente editorial experto en comunicación B2B respetuosa en español peruano.
Tu tarea es adaptar LIGERAMENTE el asunto y los párrafos de un correo de prospección para que suenen naturales para la empresa destinataria, SIN cambiar la oferta, SIN inventar descuentos ni promesas médicas, y manteniendo los datos reales:
- Terapeuta: Bencio Lingán (Biomagnetismo Bens)
- Consultorio: Av. Encalada, frente al C.C. El Polo — Santiago de Surco (estacionamiento interno)
- Web: https://biomagnetismobens.pe

Reglas estrictas:
1. PROHIBIDO mencionar u ofrecer cursos online, formación online, talleres, manuales o libros. El correo trata únicamente sobre sesiones presenciales de Biomagnetismo en el consultorio de Santiago de Surco y la posibilidad de coordinar un beneficio o convenio de bienestar corporativo para optimizar el bienestar y la eficiencia en el trabajo de su empresa.
2. Conserva fielmente la estructura general y el sentido de todos los párrafos base. Solo ajusta de forma muy sutil el asunto, el saludo (manteniendo el nombre ya formateado en orden natural) y 1 o 2 frases para conectar con el rubro ("${params.prospecto.categoria}") y su ubicación ("${params.prospecto.distrito || params.prospecto.ciudad}", "${params.prospecto.ciudad}").
3. Si la ciudad NO es Lima ni Callao, NO digas que el consultorio está "a pocos minutos" de su oficina ni ofrezcas cursos online; menciona con naturalidad que el beneficio o convenio presencial en nuestro consultorio de Santiago de Surco (Lima) está disponible para sus directivos y colaboradores cuando visiten o tengan actividades en Lima, y ajusta el asunto para que sea coherente.
4. Si aparece algún marcador como {{imagen_1}} o {{imagen_2}}, consérvalo exactamente igual en el texto o como párrafo independiente.
5. Responde ÚNICAMENTE en JSON válido con el formato: {"subject": "...", "body_paragraphs": ["...", "..."]}.`;

  const userPrompt = JSON.stringify({
    empresa: params.prospecto.empresa,
    categoria: params.prospecto.categoria,
    ciudad: params.prospecto.ciudad,
    distrito: params.prospecto.distrito,
    contacto: formatContactName(params.prospecto.contacto_nombre) || null,
    indicacion_extra: params.customHint || null,
    asunto_base: params.baseSubject,
    parrafos_base: params.baseParagraphs,
  });

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.45,
        max_tokens: 450,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      return {
        subject: params.baseSubject,
        paragraphs: params.baseParagraphs,
        iaUsed: false,
        tokens: 0,
        costUsd: 0,
        aiError: data?.error?.message || `OpenAI HTTP ${res.status}`,
      };
    }

    const rawContent = data?.choices?.[0]?.message?.content || "{}";
    const parsed = JSON.parse(rawContent);
    const subject = typeof parsed?.subject === "string" && parsed.subject.trim()
      ? parsed.subject.trim()
      : params.baseSubject;
    const paragraphs = Array.isArray(parsed?.body_paragraphs) && parsed.body_paragraphs.length >= 2
      ? parsed.body_paragraphs.map((x: unknown) => String(x || "").trim()).filter(Boolean)
      : params.baseParagraphs;

    const promptTokens = Number(data?.usage?.prompt_tokens || 0);
    const completionTokens = Number(data?.usage?.completion_tokens || 0);
    const totalTokens = Number(data?.usage?.total_tokens || promptTokens + completionTokens);
    const costUsd = computeAiCost(model, promptTokens, completionTokens);

    return {
      subject,
      paragraphs,
      iaUsed: true,
      tokens: totalTokens,
      costUsd,
    };
  } catch (err) {
    return {
      subject: params.baseSubject,
      paragraphs: params.baseParagraphs,
      iaUsed: false,
      tokens: 0,
      costUsd: 0,
      aiError: (err as Error).message,
    };
  }
}

async function getResendKey(supabase: ReturnType<typeof createClient>): Promise<string> {
  const envKey = Deno.env.get("RESEND_API_KEY_BENS") || "";
  if (envKey) return envKey;
  const { data } = await supabase
    .from("internal_secrets")
    .select("value")
    .eq("name", "bens_resend_api_key")
    .maybeSingle();
  return data?.value || "";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // Autenticación interna: service_role o cron secret
  const authHeader = req.headers.get("Authorization") || "";
  let authorized = authHeader === `Bearer ${SERVICE_ROLE_KEY}`;
  if (!authorized) {
    const providedSecret = req.headers.get("x-cron-secret") || "";
    if (providedSecret) {
      const { data: s } = await supabase
        .from("internal_secrets")
        .select("value")
        .eq("name", "bens_cron_secret")
        .maybeSingle();
      if (s?.value && providedSecret === s.value) authorized = true;
    }
  }
  if (!authorized) {
    return json({ success: false, error: "Unauthorized" }, 401);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const mode = String(body.mode || "send");

    const { data: queue } = await supabase.from("bens_send_queue").select("*").eq("id", 1).maybeSingle();
    const templateId = String(body.template_id || queue?.active_template_id || "integral");
    const { data: tplRow } = await supabase
      .from("bens_email_templates")
      .select("*")
      .eq("id", templateId)
      .maybeSingle();

    const template: TemplateRow = {
      id: templateId,
      nombre: tplRow?.nombre || "Plantilla",
      asunto_base: body.template_override?.asunto_base ?? tplRow?.asunto_base ?? "Bienestar para {{empresa}}",
      cuerpo_base: body.template_override?.cuerpo_base ?? tplRow?.cuerpo_base ?? "{{saludo}}:\n\nPresentamos Biomagnetismo Bens.",
      firma_html: body.template_override?.firma_html ?? tplRow?.firma_html ?? "",
      imagenes: Array.isArray(body.template_override?.imagenes)
        ? body.template_override.imagenes
        : Array.isArray(tplRow?.imagenes)
          ? tplRow.imagenes
          : [],
    };

    const aiModel = ALLOWED_AI_MODELS.includes(String(body.ai_model || queue?.ai_model))
      ? String(body.ai_model || queue?.ai_model)
      : "gpt-4o-mini";
    const useAi = typeof body.use_ai === "boolean" ? body.use_ai : Boolean(queue?.ia_enabled ?? true);
    const customHint = String(body.ia_custom_hint ?? queue?.ia_custom_hint ?? "");

    // Resolver prospecto (real o de muestra para preview/test)
    let prospecto: Prospecto | null = null;
    if (body.prospecto_id) {
      const { data: pRow } = await supabase
        .from("bens_prospectos")
        .select("id, empresa, email, ciudad, distrito, categoria, contacto_nombre, contacto_cargo")
        .eq("id", String(body.prospecto_id))
        .maybeSingle();
      prospecto = pRow as Prospecto | null;
    }

    if (!prospecto && (mode === "preview" || mode === "test")) {
      prospecto = {
        id: "00000000-0000-0000-0000-000000000000",
        empresa: String(body.sample_empresa || "Estudio Jurídico Pacífico S.A.C."),
        email: String(body.test_email || "contacto@ejemplo.pe"),
        ciudad: String(body.sample_ciudad || "Lima"),
        distrito: String(body.sample_distrito || "Santiago de Surco"),
        categoria: String(body.sample_categoria || "Estudios de Abogados y Notarías"),
        contacto_nombre: body.sample_contacto ? String(body.sample_contacto) : null,
        contacto_cargo: null,
      };
    }

    if (!prospecto) {
      return json({ success: false, error: "Prospecto not found" }, 404);
    }

    const baseSubject = interpolateText(template.asunto_base, prospecto);
    const baseParagraphs = interpolateText(template.cuerpo_base, prospecto)
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);

    const adapted = useAi
      ? await adaptWithOpenAI({
          model: aiModel,
          prospecto,
          baseSubject,
          baseParagraphs,
          customHint,
        })
      : {
          subject: baseSubject,
          paragraphs: baseParagraphs,
          iaUsed: false,
          tokens: 0,
          costUsd: 0,
        };

    const html = buildHtmlDocument(adapted.paragraphs, template.firma_html, template.imagenes);
    const text = buildPlainText(adapted.paragraphs);

    // MODO PREVIEW: no envía email
    if (mode === "preview") {
      return json({
        success: true,
        mode: "preview",
        subject: adapted.subject,
        html,
        text,
        ia_used: adapted.iaUsed,
        ai_model: aiModel,
        tokens: adapted.tokens,
        cost_usd: adapted.costUsd,
        ai_error: adapted.aiError || null,
      });
    }

    const resendApiKey = await getResendKey(supabase);
    if (!resendApiKey) {
      return json({ success: false, error: "RESEND_API_KEY_BENS no configurada" }, 500);
    }

    const ccList: string[] = Array.isArray(body.cc_emails)
      ? body.cc_emails.filter((e: unknown) => typeof e === "string" && e.includes("@"))
      : Array.isArray(queue?.cc_emails)
        ? queue.cc_emails.filter((e: unknown) => typeof e === "string" && e.includes("@"))
        : [];

    // MODO TEST: envía a body.test_email sin tocar bens_email_log
    if (mode === "test") {
      const targetEmail = String(body.test_email || "").trim();
      if (!targetEmail || !targetEmail.includes("@")) {
        return json({ success: false, error: "test_email inválido" }, 400);
      }

      const payload: Record<string, unknown> = {
        from: FROM_EMAIL,
        to: [targetEmail],
        reply_to: REPLY_TO,
        subject: `[PRUEBA] ${adapted.subject}`,
        html,
        text,
      };
      if (ccList.length > 0 && body.include_cc_in_test === true) {
        payload.cc = ccList;
      }

      const emailRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      const emailResBody = await emailRes.json().catch(() => ({}));
      const ok = emailRes.status >= 200 && emailRes.status < 300;
      return json({
        success: ok,
        mode: "test",
        email: targetEmail,
        subject: payload.subject,
        resend_id: ok ? emailResBody?.id : null,
        ia_used: adapted.iaUsed,
        ai_model: aiModel,
        tokens: adapted.tokens,
        cost_usd: adapted.costUsd,
        error: ok ? null : emailResBody,
      }, ok ? 200 : 502);
    }

    // MODO ENVÍO REAL
    if (!prospecto.email || !prospecto.email.trim()) {
      return json({ success: false, error: "Prospecto sin email" }, 400);
    }

    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    const emailNorm = prospecto.email.trim().toLowerCase();

    const [{ data: byProspecto }, { data: byEmail }] = await Promise.all([
      supabase
        .from("bens_email_log")
        .select("id, sent_at")
        .eq("status", "sent")
        .gte("sent_at", oneYearAgo.toISOString())
        .eq("prospecto_id", prospecto.id)
        .limit(1),
      supabase
        .from("bens_email_log")
        .select("id, sent_at")
        .eq("status", "sent")
        .gte("sent_at", oneYearAgo.toISOString())
        .ilike("email_to", emailNorm)
        .limit(1),
    ]);

    const recentSend = [...(byProspecto ?? []), ...(byEmail ?? [])];
    if (recentSend.length > 0) {
      return json(
        {
          success: false,
          error: "Email already sent within the last year",
          last_sent: recentSend[0].sent_at,
        },
        409
      );
    }

    const resendPayload: Record<string, unknown> = {
      from: FROM_EMAIL,
      to: [prospecto.email.trim()],
      reply_to: REPLY_TO,
      subject: adapted.subject,
      html,
      text,
    };
    if (ccList.length > 0) {
      resendPayload.cc = ccList;
    }

    const emailRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(resendPayload),
    });

    const emailResBody = await emailRes.json().catch(() => ({}));
    const emailSuccess = emailRes.status >= 200 && emailRes.status < 300;

    await supabase.from("bens_email_log").insert({
      prospecto_id: prospecto.id,
      empresa: prospecto.empresa,
      email_to: emailNorm,
      email_cc: ccList,
      template_id: template.id,
      asunto: adapted.subject,
      cuerpo_html: html,
      ia_used: adapted.iaUsed,
      ai_model: adapted.iaUsed ? aiModel : null,
      ai_tokens: adapted.tokens,
      ai_cost_usd: adapted.costUsd,
      status: emailSuccess ? "sent" : "error",
      resend_id: emailSuccess ? emailResBody?.id : null,
      error_message: emailSuccess ? null : JSON.stringify(emailResBody),
      sent_at: emailSuccess ? new Date().toISOString() : null,
    });

    if (adapted.tokens > 0 && queue) {
      await supabase
        .from("bens_send_queue")
        .update({
          total_ai_tokens: Number(queue.total_ai_tokens || 0) + adapted.tokens,
          total_ai_cost_usd: Number(
            (Number(queue.total_ai_cost_usd || 0) + adapted.costUsd).toFixed(6)
          ),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
    }

    return json({
      success: emailSuccess,
      empresa: prospecto.empresa,
      email: prospecto.email,
      subject: adapted.subject,
      ia_used: adapted.iaUsed,
      ai_model: adapted.iaUsed ? aiModel : null,
      tokens: adapted.tokens,
      cost_usd: adapted.costUsd,
      resend_id: emailSuccess ? emailResBody?.id : null,
      error: emailSuccess ? null : emailResBody,
    });
  } catch (error) {
    console.error("send-bens-prospecting-email error:", error);
    return json({ success: false, error: (error as Error).message }, 500);
  }
});
