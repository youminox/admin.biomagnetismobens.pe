"use client";

import { useState } from "react";
import type { EmailLog } from "@/lib/types";

export default function RecentLogsCard({ logs }: { logs: EmailLog[] }) {
  const [selectedLog, setSelectedLog] = useState<EmailLog | null>(null);
  const recent = logs.slice(0, 25);

  return (
    <section className="glass-card p-6">
      <h2 className="text-lg font-bold text-white mb-4">📋 Historial de Envíos Recientes</h2>

      {recent.length === 0 ? (
        <div className="glass-sub py-10 text-center text-xs text-slate-400">
          📭 No hay envíos registrados aún. Puedes usar &quot;Enviar Prueba&quot; arriba para validar tu primer correo.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-2.5 px-3">Fecha (Lima)</th>
                <th className="py-2.5 px-3">Empresa / Destinatario</th>
                <th className="py-2.5 px-3">Asunto Enviado</th>
                <th className="py-2.5 px-3 text-center">IA</th>
                <th className="py-2.5 px-3 text-center">Estado</th>
                <th className="py-2.5 px-3 text-center">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {recent.map((log) => (
                <tr key={log.id} className="hover:bg-white/4">
                  <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                    {new Date(log.sent_at || log.created_at).toLocaleString("es-PE")}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-white">{log.empresa || "—"}</div>
                    <div className="text-[11px] text-cyan-300">{log.email_to}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-300 max-w-xs truncate">{log.asunto}</td>
                  <td className="py-2.5 px-3 text-center">
                    {log.ia_used ? (
                      <span className="px-2 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/35 text-violet-200 text-[10px] font-bold">
                        ✨ {log.ai_model || "IA"}
                      </span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <span
                      className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${
                        log.status === "sent"
                          ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-300"
                          : "bg-rose-500/15 border-rose-400/35 text-rose-300"
                      }`}
                    >
                      {log.status === "sent" ? "✅ Enviado" : "❌ Error"}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <button
                      type="button"
                      onClick={() => setSelectedLog(log)}
                      className="text-cyan-300 hover:underline text-[11px] cursor-pointer"
                    >
                      Ver
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-2xl p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-white">Detalle del envío</h3>
              <button onClick={() => setSelectedLog(null)} className="text-slate-400 hover:text-white cursor-pointer">
                ✕
              </button>
            </div>
            <div className="text-xs text-slate-300 space-y-1 mb-4">
              <p><strong>Para:</strong> {selectedLog.email_to}</p>
              <p><strong>Asunto:</strong> {selectedLog.asunto}</p>
              {selectedLog.error_message && (
                <p className="text-rose-300"><strong>Error:</strong> {selectedLog.error_message}</p>
              )}
            </div>
            {selectedLog.cuerpo_html && (
              <div
                className="rounded-xl bg-white text-slate-800 p-4"
                dangerouslySetInnerHTML={{ __html: selectedLog.cuerpo_html }}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
