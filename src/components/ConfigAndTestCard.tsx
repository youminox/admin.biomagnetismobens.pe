"use client";

import { useState, type FormEvent } from "react";
import { adminDb } from "@/lib/adminApi";
import type { SendQueue } from "@/lib/types";
import { MAX_DAILY_LIMIT, SEND_INTERVAL_MIN } from "@/lib/types";

export default function ConfigAndTestCard({
  queue,
  onQueueUpdated,
}: {
  queue: SendQueue | null;
  onQueueUpdated: () => Promise<void>;
}) {
  const [newCc, setNewCc] = useState("");
  const [ccBusy, setCcBusy] = useState(false);
  const [ccError, setCcError] = useState("");

  const [testEmail, setTestEmail] = useState("info@biomagnetismobens.pe");
  const [includeCcInTest, setIncludeCcInTest] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const ccList = queue?.cc_emails || [];

  const saveCcList = async (updated: string[]) => {
    setCcBusy(true);
    setCcError("");
    const { error } = await adminDb
      .from("bens_send_queue")
      .update({ cc_emails: updated })
      .eq("id", 1);
    setCcBusy(false);
    if (error) {
      setCcError(error.message);
    } else {
      await onQueueUpdated();
    }
  };

  const handleAddCc = async (e: FormEvent) => {
    e.preventDefault();
    const clean = newCc.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setCcError("Ingresa un correo electrónico válido.");
      return;
    }
    if (ccList.includes(clean)) {
      setCcError("Ese correo ya está en copia.");
      return;
    }
    setNewCc("");
    await saveCcList([...ccList, clean]);
  };

  const handleRemoveCc = async (emailToRemove: string) => {
    await saveCcList(ccList.filter((c) => c !== emailToRemove));
  };

  const handleSendTest = async (e: FormEvent) => {
    e.preventDefault();
    setTestBusy(true);
    setTestResult(null);
    const { data, error } = await adminDb.functions.invoke("send-bens-prospecting-email", {
      body: {
        mode: "test",
        test_email: testEmail.trim(),
        include_cc_in_test: includeCcInTest,
      },
    });
    setTestBusy(false);
    if (error || !data?.success) {
      setTestResult({
        ok: false,
        msg: error?.message || JSON.stringify(data?.error || "No se pudo enviar la prueba"),
      });
    } else {
      setTestResult({
        ok: true,
        msg: `✅ Prueba enviada a ${data.email} (ID: ${data.resend_id || "ok"})${data.ia_used ? ` · ✨ IA ${data.ai_model}` : ""}`,
      });
    }
  };

  return (
    <section className="glass-card p-6 mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-bold text-white">📬 Configuración de Envío & Resend</h2>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="px-3 py-1 rounded-full bg-cyan-500/12 border border-cyan-400/30 text-cyan-300 font-semibold">
            ✉️ Biomagnetismo Bens &lt;info@biomagnetismobens.pe&gt;
          </span>
          <span className="px-3 py-1 rounded-full bg-amber-500/12 border border-amber-400/30 text-amber-300 font-semibold">
            ⏱ 1 email cada {SEND_INTERVAL_MIN} min · máx. {MAX_DAILY_LIMIT}/día
          </span>
          <span className="px-3 py-1 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-300 font-semibold">
            🔒 1 envío por año máximo
          </span>
        </div>
      </div>

      <p className="text-xs text-slate-400 mb-5">
        📍 Consultorio en firma: <strong className="text-slate-200">Av. Encalada, frente al C.C. El Polo — Santiago de Surco (Estacionamiento interno)</strong> · Web:{" "}
        <a href="https://biomagnetismobens.pe" target="_blank" rel="noreferrer" className="text-cyan-300 hover:underline">
          biomagnetismobens.pe
        </a>
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* CC Editable */}
        <div className="glass-sub p-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-bold text-white">👥 Copia (CC) editable</h3>
            <span className="text-[11px] text-slate-400">{ccList.length} destinatario(s)</span>
          </div>
          <p className="text-xs text-slate-400 mb-3">
            Agrega o quita correos que recibirán copia de cada prospección enviada. Si está vacío, se envía solo al prospecto con Reply-To a info@biomagnetismobens.pe.
          </p>

          <form onSubmit={handleAddCc} className="flex gap-2 mb-3">
            <input
              type="email"
              value={newCc}
              onChange={(e) => setNewCc(e.target.value)}
              placeholder="ejemplo@biomagnetismobens.pe"
              className="bens-input flex-1 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={ccBusy}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 transition cursor-pointer"
            >
              + Agregar CC
            </button>
          </form>

          {ccError && <p className="text-xs text-rose-300 mb-2">{ccError}</p>}

          <div className="flex flex-wrap gap-2">
            {ccList.length === 0 ? (
              <span className="text-xs text-slate-500 italic">Sin copias CC configuradas</span>
            ) : (
              ccList.map((cc) => (
                <span
                  key={cc}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/8 border border-white/15 text-xs text-slate-200"
                >
                  {cc}
                  <button
                    type="button"
                    disabled={ccBusy}
                    onClick={() => handleRemoveCc(cc)}
                    title="Quitar CC"
                    className="text-rose-300 hover:text-rose-200 font-bold cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))
            )}
          </div>
        </div>

        {/* Prueba de Envío Real */}
        <div className="glass-sub p-4">
          <h3 className="text-sm font-bold text-white mb-2">🧪 Enviar correo de prueba real</h3>
          <p className="text-xs text-slate-400 mb-3">
            Envía un email de prueba usando tu plantilla activa y configuración actual de IA sin afectar los contadores diarios ni el historial de prospectos.
          </p>
          <form onSubmit={handleSendTest} className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              required
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="tu-correo@ejemplo.com"
              className="bens-input flex-1 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={testBusy}
              className="btn-shine px-4 py-2 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#8cc63f] to-[#22d3ee] cursor-pointer disabled:opacity-60"
            >
              {testBusy ? "Enviando..." : "📨 Enviar Prueba"}
            </button>
          </form>

          {ccList.length > 0 && (
            <label className="inline-flex items-center gap-2 mt-2.5 text-[11px] text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCcInTest}
                onChange={(e) => setIncludeCcInTest(e.target.checked)}
                className="accent-cyan-400"
              />
              Incluir también los correos en CC durante esta prueba
            </label>
          )}

          {testResult && (
            <div
              className={`mt-3 px-3 py-2 rounded-xl text-xs border ${
                testResult.ok
                  ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-200"
                  : "bg-rose-500/15 border-rose-400/35 text-rose-200"
              }`}
            >
              {testResult.msg}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
