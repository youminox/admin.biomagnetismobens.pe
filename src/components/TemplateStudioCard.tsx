"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { adminDb, adminUploadImage } from "@/lib/adminApi";
import {
  AI_MODEL_OPTIONS,
  type EmailTemplate,
  type ProspectoWithStatus,
  type SendQueue,
  type TemplateImage,
} from "@/lib/types";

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

function localInterpolate(raw: string, p: ProspectoWithStatus | null): string {
  const empresa = p?.empresa || "Estudio Jurídico Pacífico S.A.C.";
  const distrito = p?.distrito || "Santiago de Surco";
  const ciudad = p?.ciudad || "Lima";
  const categoria = p?.categoria || "Estudios de Abogados y Notarías";
  const formattedName = formatContactName(p?.contacto_nombre);
  const contacto = formattedName || `equipo de ${empresa}`;
  const saludo = formattedName
    ? `Estimado/a ${formattedName}`
    : `Estimado equipo de ${empresa}`;
  const ubicacion = p?.distrito
    ? ` en ${p.distrito}`
    : p?.ciudad
      ? ` en ${p.ciudad}`
      : " en Santiago de Surco";

  return raw
    .replace(/\{\{\s*saludo\s*\}\}/gi, saludo)
    .replace(/\{\{\s*empresa\s*\}\}/gi, empresa)
    .replace(/\{\{\s*contacto\s*\}\}/gi, contacto)
    .replace(/\{\{\s*distrito\s*\}\}/gi, distrito)
    .replace(/\{\{\s*ciudad\s*\}\}/gi, ciudad)
    .replace(/\{\{\s*categoria\s*\}\}/gi, categoria)
    .replace(/\{\{\s*ubicacion\s*\}\}/gi, ubicacion);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderLocalImageHtml(img: TemplateImage): string {
  const w = Math.min(600, Math.max(120, Math.round(Number(img.width || 540))));
  const alt = escapeHtml(img.alt || "Biomagnetismo Bens");
  const imgTag = `<img src="${escapeHtml(img.url)}" alt="${alt}" width="${w}" style="display:block;margin:0 auto;width:100%;max-width:${w}px;height:auto;border-radius:10px;border:0;" />`;
  const inner =
    img.link_url && /^https?:\/\//i.test(img.link_url)
      ? `<a href="${escapeHtml(img.link_url)}" target="_blank" rel="noreferrer" style="text-decoration:none;">${imgTag}</a>`
      : imgTag;
  return `<div style="margin:16px 0;text-align:center;">${inner}</div>`;
}

function buildLocalHtml(bodyText: string, firmaHtml: string, images: TemplateImage[]): string {
  const validImages = (images || []).filter((i) => i && i.url && i.url.startsWith("https://"));
  const topBlocks = validImages.filter((i) => i.position === "top").map(renderLocalImageHtml);
  const midBlocks = validImages.filter((i) => i.position === "middle").map(renderLocalImageHtml);
  const botBlocks = validImages.filter((i) => i.position === "bottom").map(renderLocalImageHtml);

  const inlineMap = new Map<string, TemplateImage>();
  validImages.forEach((img, idx) => {
    inlineMap.set(`{{imagen_${idx + 1}}}`, img);
    if (img.id) inlineMap.set(`{{${img.id}}}`, img);
  });

  const paragraphs = bodyText
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  const middleInsertIdx = paragraphs.length > 1 ? 1 : 0;
  const rendered: string[] = [...topBlocks];

  paragraphs.forEach((para, idx) => {
    const direct = inlineMap.get(para);
    if (direct) {
      rendered.push(renderLocalImageHtml(direct));
    } else {
      let linked = escapeHtml(para)
        .replace(
          /(https?:\/\/[^\s<]+)/g,
          '<a href="$1" style="color:#0284c7;text-decoration:underline;font-weight:600;">$1</a>'
        )
        .replace(/\n/g, "<br>");
      for (const [marker, img] of inlineMap.entries()) {
        const escMarker = escapeHtml(marker);
        if (linked.includes(escMarker)) {
          linked = linked.split(escMarker).join(renderLocalImageHtml(img));
        }
      }
      rendered.push(`<p style="margin:0 0 14px;">${linked}</p>`);
    }
    if (idx === middleInsertIdx && midBlocks.length > 0) {
      rendered.push(...midBlocks);
    }
  });

  rendered.push(...botBlocks);

  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;font-size:14.5px;line-height:1.65;">${rendered.join("")}${firmaHtml}</div>`;
}

async function prepareImageForUpload(
  file: File
): Promise<{ filename: string; content_type: string; base64: string }> {
  const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  if (!allowed.includes(file.type)) {
    throw new Error("Formato no soportado. Usa JPG, PNG, WebP o GIF.");
  }

  const readAsDataUrl = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("No se pudo leer el archivo"));
      reader.readAsDataURL(blob);
    });

  // Si es GIF o pesa < 750 KB y no requiere compresión, subir directo
  if (file.type === "image/gif" || file.size <= 750 * 1024) {
    const base64 = await readAsDataUrl(file);
    return { filename: file.name, content_type: file.type, base64 };
  }

  // Redimensionar suavemente en canvas hasta máx. 1200px de ancho
  const dataUrl = await readAsDataUrl(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("No se pudo procesar la imagen"));
    el.src = dataUrl;
  });

  const maxW = 1200;
  const scale = img.width > maxW ? maxW / img.width : 1;
  const targetW = Math.round(img.width * scale);
  const targetH = Math.round(img.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { filename: file.name, content_type: file.type, base64: dataUrl };
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const outMime = file.type === "image/png" ? "image/png" : "image/jpeg";
  const compressed = canvas.toDataURL(outMime, 0.86);
  return { filename: file.name, content_type: outMime, base64: compressed };
}

export default function TemplateStudioCard({
  templates,
  queue,
  prospectos,
  onReload,
}: {
  templates: EmailTemplate[];
  queue: SendQueue | null;
  prospectos: ProspectoWithStatus[];
  onReload: () => Promise<void>;
}) {
  const [modeTab, setModeTab] = useState<"preview" | "edit">("preview");
  const [sampleId, setSampleId] = useState<string>("");

  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftFirma, setDraftFirma] = useState("");
  const [draftImages, setDraftImages] = useState<TemplateImage[]>([]);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");

  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadErr, setUploadErr] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [aiBusy, setAiBusy] = useState(false);
  const [aiPreview, setAiPreview] = useState<{
    subject: string;
    html: string;
    tokens: number;
    cost_usd: number;
    model: string;
    ia_used: boolean;
    error?: string | null;
  } | null>(null);

  const [hintDraft, setHintDraft] = useState("");
  const [aiConfigBusy, setAiConfigBusy] = useState(false);

  useEffect(() => {
    if (queue) setHintDraft(queue.ia_custom_hint || "");
  }, [queue]);

  const currentTemplate = useMemo(
    () =>
      templates.find((t) => t.id === (queue?.active_template_id || "integral")) ||
      templates[0] ||
      null,
    [templates, queue?.active_template_id]
  );

  useEffect(() => {
    if (!currentTemplate) return;
    setDraftSubject(currentTemplate.asunto_base);
    setDraftBody(currentTemplate.cuerpo_base);
    setDraftFirma(currentTemplate.firma_html);
    setDraftImages(Array.isArray(currentTemplate.imagenes) ? currentTemplate.imagenes : []);
    setAiPreview(null);
    setSaveMsg("");
    setUploadErr("");
  }, [currentTemplate]);

  const previewProspectos = useMemo(() => {
    const allowLima = queue?.enviar_lima ?? true;
    const allowProv = queue?.enviar_provincias ?? false;
    const prioDistritos =
      queue?.prioridad_distritos && queue.prioridad_distritos.length > 0
        ? queue.prioridad_distritos
        : ["Santiago de Surco", "La Molina", "San Borja", "Miraflores"];

    const rank = (p: ProspectoWithStatus) => {
      const inLima = p.ciudad === "Lima" || p.ciudad === "Callao";
      if (allowLima && inLima) {
        const idx = prioDistritos.indexOf(p.distrito);
        if (idx !== -1) return idx;
        return 100;
      }
      if (allowProv && !inLima) return 200;
      if (inLima) return 300;
      return 400;
    };

    return [...prospectos]
      .sort((a, b) => {
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        const aHasContact = a.contacto_nombre?.trim() ? 0 : 1;
        const bHasContact = b.contacto_nombre?.trim() ? 0 : 1;
        if (aHasContact !== bHasContact) return aHasContact - bHasContact;
        return a.empresa.localeCompare(b.empresa);
      })
      .slice(0, 100);
  }, [prospectos, queue]);

  const sampleProspecto = useMemo(() => {
    if (sampleId) {
      const found = prospectos.find((p) => p.id === sampleId);
      if (found) return found;
    }
    return previewProspectos[0] || null;
  }, [prospectos, previewProspectos, sampleId]);

  const localPreviewSubject = useMemo(
    () => localInterpolate(draftSubject, sampleProspecto),
    [draftSubject, sampleProspecto]
  );

  const localPreviewHtml = useMemo(
    () => buildLocalHtml(localInterpolate(draftBody, sampleProspecto), draftFirma, draftImages),
    [draftBody, draftFirma, draftImages, sampleProspecto]
  );

  const handleSaveTemplate = async () => {
    if (!currentTemplate) return;
    setSaveBusy(true);
    setSaveMsg("");
    const { error } = await adminDb
      .from("bens_email_templates")
      .update({
        asunto_base: draftSubject,
        cuerpo_base: draftBody,
        firma_html: draftFirma,
        imagenes: draftImages,
      })
      .eq("id", currentTemplate.id);
    setSaveBusy(false);
    if (error) {
      setSaveMsg("❌ Error: " + error.message);
    } else {
      setSaveMsg("✅ Plantilla e imágenes guardadas correctamente");
      await onReload();
    }
  };

  const handleFilesUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadErr("");
    setUploadBusy(true);
    const added: TemplateImage[] = [];
    try {
      for (const file of Array.from(files)) {
        if (draftImages.length + added.length >= 8) {
          setUploadErr("Máximo 8 imágenes por plantilla.");
          break;
        }
        const prepared = await prepareImageForUpload(file);
        const res = await adminUploadImage(prepared);
        if (res.error || !res.url) {
          setUploadErr(res.error || "No se pudo subir la imagen");
          continue;
        }
        const nextIdx = draftImages.length + added.length + 1;
        added.push({
          id: `imagen_${nextIdx}`,
          url: res.url,
          alt: file.name.replace(/\.[^.]+$/, "") || "Biomagnetismo Bens",
          link_url: "https://biomagnetismobens.pe",
          position: "bottom",
          width: 540,
        });
      }
      if (added.length > 0) {
        setDraftImages((prev) => [...prev, ...added]);
        setSaveMsg("📸 Foto subida. Pulsa 'Guardar Plantilla' para fijar los cambios.");
      }
    } catch (err) {
      setUploadErr((err as Error).message);
    } finally {
      setUploadBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const updateImageField = (idx: number, patch: Partial<TemplateImage>) => {
    setDraftImages((prev) => prev.map((im, i) => (i === idx ? { ...im, ...patch } : im)));
  };

  const removeImage = (idx: number) => {
    setDraftImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const handlePreviewWithAi = async () => {
    setAiBusy(true);
    setAiPreview(null);
    const { data, error } = await adminDb.functions.invoke("send-bens-prospecting-email", {
      body: {
        mode: "preview",
        use_ai: true,
        ai_model: queue?.ai_model || "gpt-4o-mini",
        ia_custom_hint: hintDraft,
        template_id: currentTemplate?.id || "integral",
        template_override: {
          asunto_base: draftSubject,
          cuerpo_base: draftBody,
          firma_html: draftFirma,
          imagenes: draftImages,
        },
        ...(sampleProspecto
          ? { prospecto_id: sampleProspecto.id }
          : {
              sample_empresa: "Estudio Jurídico Pacífico S.A.C.",
              sample_ciudad: "Lima",
              sample_distrito: "Santiago de Surco",
              sample_categoria: "Estudios de Abogados y Notarías",
            }),
      },
    });
    setAiBusy(false);
    if (error || !data?.success) {
      setAiPreview({
        subject: localPreviewSubject,
        html: localPreviewHtml,
        tokens: 0,
        cost_usd: 0,
        model: queue?.ai_model || "gpt-4o-mini",
        ia_used: false,
        error: error?.message || data?.error || "Error al generar vista previa IA",
      });
    } else {
      setAiPreview({
        subject: data.subject,
        html: data.html,
        tokens: Number(data.tokens || 0),
        cost_usd: Number(data.cost_usd || 0),
        model: data.ai_model || queue?.ai_model || "gpt-4o-mini",
        ia_used: Boolean(data.ia_used),
        error: data.ai_error || null,
      });
    }
  };

  const updateAiSettings = async (patch: Record<string, unknown>) => {
    setAiConfigBusy(true);
    await adminDb.from("bens_send_queue").update(patch).eq("id", 1);
    setAiConfigBusy(false);
    await onReload();
  };

  const insertVariable = (token: string) => {
    setDraftBody((prev) => `${prev}${prev.endsWith(" ") || prev.endsWith("\n") ? "" : " "}${token}`);
  };

  return (
    <section className="glass-card p-6 mb-6">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="text-lg font-bold text-white">
            ✉️ Estudio de Plantillas — Previsualización & Edición
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Visualiza el asunto y cuerpo exacto del email, sube imágenes y edita el mensaje base para tus envíos.
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-full bg-slate-950/60 border border-white/10">
          <button
            type="button"
            onClick={() => setModeTab("preview")}
            className={`px-4 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
              modeTab === "preview"
                ? "bg-gradient-to-r from-[#22d3ee] to-[#0093dd] text-slate-950"
                : "text-slate-300 hover:text-white"
            }`}
          >
            👁️ Previsualizar
          </button>
          <button
            type="button"
            onClick={() => setModeTab("edit")}
            className={`px-4 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
              modeTab === "edit"
                ? "bg-gradient-to-r from-[#8cc63f] to-[#22d3ee] text-slate-950"
                : "text-slate-300 hover:text-white"
            }`}
          >
            ✏️ Editar Mensaje
          </button>
        </div>
      </div>

      {/* Banner visible de mejora ligera con IA */}
      <div className="rounded-2xl p-4 mb-5 bg-gradient-to-r from-cyan-500/12 via-violet-500/10 to-lime-500/10 border border-cyan-400/30">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="text-xl">✨</span>
            <div>
              <p className="text-xs sm:text-sm font-bold text-white">
                Mejora ligera automática con IA ({queue?.ia_enabled ? "Activada" : "Desactivada"})
              </p>
              <p className="text-xs text-slate-300 mt-0.5">
                Al enviar cada correo, la IA adapta ligeramente el asunto, el saludo y 1–2 frases según el{" "}
                <strong>rubro, distrito y ciudad</strong> de la empresa, manteniendo intacta tu estructura, imágenes y firma.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={queue?.ai_model || "gpt-4o-mini"}
              disabled={aiConfigBusy}
              onChange={(e) => updateAiSettings({ ai_model: e.target.value })}
              className="bens-input px-3 py-1.5 text-xs"
            >
              {AI_MODEL_OPTIONS.map((m) => (
                <option key={m.id} value={m.id} className="bg-slate-900 text-white">
                  {m.label} · {m.cost1k}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={aiConfigBusy}
              onClick={() => updateAiSettings({ ia_enabled: !queue?.ia_enabled })}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                queue?.ia_enabled
                  ? "bg-emerald-500/20 border-emerald-400/45 text-emerald-200"
                  : "bg-white/5 border-white/15 text-slate-400"
              }`}
            >
              {queue?.ia_enabled ? "✅ IA Activa" : "⏸ IA Pausada"}
            </button>
          </div>
        </div>
      </div>

      {/* Plantilla Global Única */}
      {currentTemplate && (
        <div className="mb-5 p-4 rounded-2xl bg-cyan-500/10 border border-cyan-400/35 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-white">🌐 {currentTemplate.nombre}</span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold text-emerald-300">
                PLANTILLA GLOBAL ACTIVA
              </span>
              {draftImages.length > 0 && (
                <span className="text-[11px] text-slate-300">🖼️ {draftImages.length} imagen(es)</span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-1">
              {currentTemplate.descripcion ||
                "Mensaje global único adaptado ligeramente por IA según el rubro y ubicación de cada empresa."}
            </p>
          </div>
        </div>
      )}

      {modeTab === "preview" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[240px]">
              <label className="text-xs text-slate-400 shrink-0">Probar con empresa:</label>
              <select
                value={sampleProspecto?.id || ""}
                onChange={(e) => {
                  setSampleId(e.target.value);
                  setAiPreview(null);
                }}
                className="bens-input flex-1 max-w-md px-3 py-2 text-xs"
              >
                {previewProspectos.length === 0 ? (
                  <option value="" className="bg-slate-900">
                    Estudio Jurídico Pacífico S.A.C. (Santiago de Surco, Lima)
                  </option>
                ) : (
                  previewProspectos.map((p) => (
                    <option key={p.id} value={p.id} className="bg-slate-900 text-white">
                      {p.empresa} ({p.distrito || p.ciudad} · {p.categoria})
                    </option>
                  ))
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={handlePreviewWithAi}
              disabled={aiBusy}
              className="btn-shine px-4 py-2 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#a78bfa] via-[#22d3ee] to-[#8cc63f] cursor-pointer disabled:opacity-60"
            >
              {aiBusy ? "✨ Adaptando con IA..." : "✨ Simular adaptación con IA"}
            </button>
          </div>

          {aiPreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-violet-500/15 border border-violet-400/35 text-xs text-violet-200">
              <span>
                {aiPreview.ia_used
                  ? `✨ Vista previa adaptada con ${aiPreview.model}`
                  : `⚠️ Se mostró el mensaje base (${aiPreview.error || "IA desactivada"})`}
              </span>
              {aiPreview.ia_used && (
                <span className="text-[11px] text-slate-300">
                  {aiPreview.tokens} tokens · ${aiPreview.cost_usd.toFixed(6)} USD
                </span>
              )}
            </div>
          )}

          {/* Simulador de bandeja de entrada */}
          <div className="rounded-2xl overflow-hidden border border-white/15 bg-white text-slate-800 shadow-2xl">
            <div className="bg-slate-100 border-b border-slate-200 px-5 py-3.5 text-xs space-y-1">
              <div>
                <span className="text-slate-500 font-semibold">De: </span>
                <span className="text-slate-800">Biomagnetismo Bens &lt;info@biomagnetismobens.pe&gt;</span>
              </div>
              <div>
                <span className="text-slate-500 font-semibold">Para: </span>
                <span className="text-slate-800">
                  {sampleProspecto ? `${sampleProspecto.empresa} <${sampleProspecto.email}>` : "contacto@empresa.pe"}
                </span>
              </div>
              {(queue?.cc_emails?.length || 0) > 0 && (
                <div>
                  <span className="text-slate-500 font-semibold">CC: </span>
                  <span className="text-slate-700">{queue?.cc_emails.join(", ")}</span>
                </div>
              )}
              <div className="pt-1">
                <span className="text-slate-500 font-semibold">Asunto: </span>
                <strong className="text-slate-900 text-sm">
                  {aiPreview ? aiPreview.subject : localPreviewSubject}
                </strong>
              </div>
            </div>
            <div
              className="p-6 max-h-[520px] overflow-y-auto"
              dangerouslySetInnerHTML={{
                __html: aiPreview ? aiPreview.html : localPreviewHtml,
              }}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Asunto base del correo
            </label>
            <input
              type="text"
              value={draftSubject}
              onChange={(e) => setDraftSubject(e.target.value)}
              className="bens-input w-full px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Cuerpo del mensaje (usa doble salto de línea entre párrafos)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {["{{saludo}}", "{{empresa}}", "{{distrito}}", "{{ciudad}}", "{{categoria}}", "{{ubicacion}}"].map(
                  (v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => insertVariable(v)}
                      className="px-2 py-0.5 rounded-md bg-white/8 hover:bg-cyan-500/20 border border-white/12 text-[11px] font-mono text-cyan-200 cursor-pointer"
                    >
                      +{v}
                    </button>
                  )
                )}
              </div>
            </div>
            <textarea
              rows={9}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              className="bens-input w-full px-3.5 py-3 text-sm leading-relaxed"
            />
          </div>

          {/* Sección Subida de Imágenes */}
          <div className="glass-sub p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">🖼️ Imágenes de la Plantilla</h3>
                <p className="text-[11px] text-slate-400">
                  Sube fotos del consultorio, banner corporativo o flyers (JPG, PNG, WebP o GIF). Se optimizan automáticamente para correo.
                </p>
              </div>
              <span className="text-[11px] text-slate-400">{draftImages.length} / 8 imágenes</span>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilesUpload(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-5 text-center cursor-pointer transition ${
                isDragging
                  ? "border-cyan-400 bg-cyan-500/15"
                  : "border-white/20 bg-slate-950/35 hover:border-cyan-400/50 hover:bg-white/5"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                className="hidden"
                onChange={(e) => handleFilesUpload(e.target.files)}
              />
              <p className="text-xs sm:text-sm font-semibold text-cyan-200">
                {uploadBusy
                  ? "⏳ Subiendo y optimizando foto..."
                  : "📤 Haz clic aquí o arrastra una o varias fotos"}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Se alojan en Supabase Storage con URL HTTPS pública lista para Gmail/Outlook.
              </p>
            </div>

            {uploadErr && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/30 rounded-xl px-3 py-2">
                {uploadErr}
              </p>
            )}

            {draftImages.length > 0 && (
              <div className="space-y-2.5 pt-1">
                {draftImages.map((img, idx) => (
                  <div
                    key={`${img.url}-${idx}`}
                    className="rounded-xl bg-slate-950/50 border border-white/10 p-3 flex flex-col sm:flex-row gap-3 items-start sm:items-center"
                  >
                    <img
                      src={img.url}
                      alt={img.alt}
                      className="w-20 h-20 object-cover rounded-lg border border-white/15 shrink-0 bg-white/5"
                    />
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2 w-full">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">Ubicación en el email</label>
                        <select
                          value={img.position}
                          onChange={(e) =>
                            updateImageField(idx, {
                              position: e.target.value as TemplateImage["position"],
                            })
                          }
                          className="bens-input w-full px-2.5 py-1.5 text-xs"
                        >
                          <option value="top" className="bg-slate-900">⬆️ Arriba (Banner)</option>
                          <option value="middle" className="bg-slate-900">↕️ En medio del texto</option>
                          <option value="bottom" className="bg-slate-900">⬇️ Debajo del texto</option>
                          <option value="inline" className="bg-slate-900">📌 Manual ({`{{imagen_${idx + 1}}}`})</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">Tamaño</label>
                        <select
                          value={img.width}
                          onChange={(e) => updateImageField(idx, { width: Number(e.target.value) })}
                          className="bens-input w-full px-2.5 py-1.5 text-xs"
                        >
                          <option value={540} className="bg-slate-900">Ancho completo (540px)</option>
                          <option value={380} className="bg-slate-900">Mediano (380px)</option>
                          <option value={200} className="bg-slate-900">Pequeño / Logo (200px)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">Enlace al hacer clic</label>
                        <input
                          type="text"
                          value={img.link_url}
                          onChange={(e) => updateImageField(idx, { link_url: e.target.value })}
                          placeholder="https://biomagnetismobens.pe"
                          className="bens-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>

                      <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={img.alt}
                            onChange={(e) => updateImageField(idx, { alt: e.target.value })}
                            placeholder="Texto alternativo"
                            className="bens-input px-2.5 py-1 text-[11px] w-44"
                          />
                          {img.position === "inline" && (
                            <button
                              type="button"
                              onClick={() => insertVariable(`\n\n{{imagen_${idx + 1}}}\n\n`)}
                              className="px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-[11px] font-mono text-cyan-200 cursor-pointer"
                            >
                              + Insertar {`{{imagen_${idx + 1}}}`}
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeImage(idx)}
                          className="text-xs text-rose-300 hover:text-rose-200 font-semibold cursor-pointer"
                        >
                          🗑️ Quitar
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Firma HTML (incluye dirección en Surco y nota aclaratoria)
            </label>
            <textarea
              rows={4}
              value={draftFirma}
              onChange={(e) => setDraftFirma(e.target.value)}
              className="bens-input w-full px-3.5 py-2.5 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Instrucción opcional para la IA (tono o detalle extra)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={hintDraft}
                onChange={(e) => setHintDraft(e.target.value)}
                placeholder="Ej: Mantén un tono cordial y ejecutivo, sin sonar insistente."
                className="bens-input flex-1 px-3.5 py-2 text-xs"
              />
              <button
                type="button"
                disabled={aiConfigBusy}
                onClick={() => updateAiSettings({ ia_custom_hint: hintDraft })}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/8 hover:bg-white/15 border border-white/15 text-slate-200 cursor-pointer"
              >
                Guardar indicación IA
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs text-emerald-300">{saveMsg}</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setModeTab("preview");
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/8 hover:bg-white/15 border border-white/15 text-slate-200 cursor-pointer"
              >
                👁️ Ver vista previa
              </button>
              <button
                type="button"
                disabled={saveBusy}
                onClick={handleSaveTemplate}
                className="btn-shine px-5 py-2.5 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#8cc63f] to-[#22d3ee] cursor-pointer disabled:opacity-60"
              >
                {saveBusy ? "Guardando..." : "💾 Guardar Plantilla"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
