"use client";

import { useEffect, useMemo, useState } from "react";
import { adminDb } from "@/lib/adminApi";
import {
  AI_MODEL_OPTIONS,
  type EmailTemplate,
  type ProspectoWithStatus,
  type SendQueue,
} from "@/lib/types";

function localInterpolate(raw: string, p: ProspectoWithStatus | null): string {
  const empresa = p?.empresa || "Estudio Jurídico Pacífico S.A.C.";
  const distrito = p?.distrito || "Santiago de Surco";
  const ciudad = p?.ciudad || "Lima";
  const categoria = p?.categoria || "Estudios de Abogados y Notarías";
  const contacto = p?.contacto_nombre?.trim() || `equipo de ${empresa}`;
  const saludo = p?.contacto_nombre?.trim()
    ? `Estimado/a ${p.contacto_nombre.trim()}`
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

function buildLocalHtml(bodyText: string, firmaHtml: string): string {
  const escaped = bodyText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const blocks = escaped
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => {
      const linked = b
        .replace(
          /(https?:\/\/[^\s<]+)/g,
          '<a href="$1" style="color:#0284c7;text-decoration:underline;font-weight:600;">$1</a>'
        )
        .replace(/\n/g, "<br>");
      return `<p style="margin:0 0 14px;">${linked}</p>`;
    })
    .join("");

  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;font-size:14.5px;line-height:1.65;">${blocks}${firmaHtml}</div>`;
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
  const [selectedId, setSelectedId] = useState<string>("integral");
  const [modeTab, setModeTab] = useState<"preview" | "edit">("preview");
  const [sampleId, setSampleId] = useState<string>("");

  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftFirma, setDraftFirma] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");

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
    if (queue?.active_template_id && templates.some((t) => t.id === queue.active_template_id)) {
      setSelectedId((prev) => prev || queue.active_template_id);
    }
    if (queue) setHintDraft(queue.ia_custom_hint || "");
  }, [queue, templates]);

  const currentTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) || templates[0] || null,
    [templates, selectedId]
  );

  useEffect(() => {
    if (!currentTemplate) return;
    setDraftSubject(currentTemplate.asunto_base);
    setDraftBody(currentTemplate.cuerpo_base);
    setDraftFirma(currentTemplate.firma_html);
    setAiPreview(null);
    setSaveMsg("");
  }, [currentTemplate]);

  const sampleProspecto = useMemo(() => {
    if (sampleId) {
      const found = prospectos.find((p) => p.id === sampleId);
      if (found) return found;
    }
    return prospectos[0] || null;
  }, [prospectos, sampleId]);

  const localPreviewSubject = useMemo(
    () => localInterpolate(draftSubject, sampleProspecto),
    [draftSubject, sampleProspecto]
  );

  const localPreviewHtml = useMemo(
    () => buildLocalHtml(localInterpolate(draftBody, sampleProspecto), draftFirma),
    [draftBody, draftFirma, sampleProspecto]
  );

  const handleSetActiveTemplate = async (id: string) => {
    setSelectedId(id);
    await adminDb.from("bens_send_queue").update({ active_template_id: id }).eq("id", 1);
    await onReload();
  };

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
      })
      .eq("id", currentTemplate.id);
    setSaveBusy(false);
    if (error) {
      setSaveMsg("❌ Error: " + error.message);
    } else {
      setSaveMsg("✅ Plantilla guardada correctamente");
      await onReload();
    }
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
            Visualiza el asunto y cuerpo exacto del email o edita el mensaje base para tus envíos.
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
                <strong>rubro, distrito y ciudad</strong> de la empresa, manteniendo intacta tu estructura, dirección y firma.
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

      {/* Selector de plantillas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mb-5">
        {templates.map((tpl) => {
          const isSelected = tpl.id === currentTemplate?.id;
          const isActiveQueue = tpl.id === queue?.active_template_id;
          return (
            <div
              key={tpl.id}
              onClick={() => setSelectedId(tpl.id)}
              className={`p-3.5 rounded-2xl border cursor-pointer transition ${
                isSelected
                  ? "bg-cyan-500/12 border-cyan-400/50 shadow-lg shadow-cyan-500/10"
                  : "bg-white/4 border-white/10 hover:border-white/25"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs font-bold text-white truncate">{tpl.nombre}</span>
                {isActiveQueue && (
                  <span className="shrink-0 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold text-emerald-300">
                    EN USO
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 line-clamp-2">{tpl.descripcion}</p>
              {!isActiveQueue && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSetActiveTemplate(tpl.id);
                  }}
                  className="mt-2 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 cursor-pointer"
                >
                  Usar en envíos →
                </button>
              )}
            </div>
          );
        })}
      </div>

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
                {prospectos.length === 0 ? (
                  <option value="" className="bg-slate-900">
                    Estudio Jurídico Pacífico S.A.C. (Santiago de Surco, Lima)
                  </option>
                ) : (
                  prospectos.slice(0, 80).map((p) => (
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
              className="p-6 max-h-[440px] overflow-y-auto"
              dangerouslySetInnerHTML={{
                __html: aiPreview ? aiPreview.html : localPreviewHtml,
              }}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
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
              rows={10}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              className="bens-input w-full px-3.5 py-3 text-sm leading-relaxed"
            />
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
