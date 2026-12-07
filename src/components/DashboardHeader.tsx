"use client";

import { useState, type FormEvent } from "react";
import { adminChangePassword, adminLogout, getAdminEmail } from "@/lib/adminApi";
import type { SendQueue } from "@/lib/types";
import { MAX_DAILY_LIMIT } from "@/lib/types";

export default function DashboardHeader({
  queue,
  sentToday,
  loading,
  onRefresh,
  onLoggedOut,
}: {
  queue: SendQueue | null;
  sentToday: number;
  loading: boolean;
  onRefresh: () => void;
  onLoggedOut: () => void;
}) {
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [currPwd, setCurrPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [pwdMsg, setPwdMsg] = useState("");
  const [pwdErr, setPwdErr] = useState("");
  const [pwdBusy, setPwdBusy] = useState(false);

  const email = getAdminEmail() || "info@biomagnetismobens.pe";
  const dailyLimit = queue?.daily_limit || MAX_DAILY_LIMIT;
  const pct = Math.min(100, Math.round((sentToday / dailyLimit) * 100));

  const handleLogout = async () => {
    await adminLogout();
    onLoggedOut();
  };

  const handleChangePwd = async (e: FormEvent) => {
    e.preventDefault();
    setPwdMsg("");
    setPwdErr("");
    setPwdBusy(true);
    const res = await adminChangePassword(currPwd, newPwd);
    setPwdBusy(false);
    if (res.ok) {
      setPwdMsg("Contraseña actualizada correctamente.");
      setCurrPwd("");
      setNewPwd("");
      setTimeout(() => setShowPwdModal(false), 1200);
    } else {
      setPwdErr(res.error || "Error al cambiar contraseña");
    }
  };

  return (
    <>
      <header className="glass-card p-6 mb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/12 border border-emerald-400/35 text-emerald-300 text-xs font-bold mb-3">
              <span className="live-dot" />
              {queue?.active ? "Cola automática activa (cada 30 min)" : "Sistema listo · En espera"}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
              📧 <span className="text-gradient">Email Potencial</span> — Biomagnetismo Bens
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Prospección comercial inteligente para empresas en Lima y todo el Perú · Remitente{" "}
              <span className="text-cyan-300 font-medium">info@biomagnetismobens.pe</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400 px-3 py-1.5 rounded-full bg-white/5 border border-white/10">
              👤 {email}
            </span>
            <button
              onClick={onRefresh}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/6 hover:bg-cyan-500/15 border border-white/12 hover:border-cyan-400/40 text-slate-100 transition cursor-pointer"
            >
              {loading ? "⏳ Actualizando..." : "🔄 Actualizar"}
            </button>
            <button
              onClick={() => {
                setPwdErr("");
                setPwdMsg("");
                setShowPwdModal(true);
              }}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/6 hover:bg-white/12 border border-white/12 text-slate-200 transition cursor-pointer"
            >
              🔑 Clave
            </button>
            <button
              onClick={handleLogout}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 transition cursor-pointer"
            >
              Salir
            </button>
          </div>
        </div>

        {/* Barra de progreso diaria + gasto IA */}
        <div className="mt-5 pt-4 border-t border-white/10 grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
          <div className="md:col-span-2">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-slate-300 font-semibold">
                Cuota de hoy (Hora Lima): <strong className="text-cyan-300">{sentToday}</strong> / {dailyLimit} emails
              </span>
              <span className="text-slate-400">{pct}% completado</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-950/70 border border-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#8cc63f] via-[#22d3ee] to-[#0093dd] transition-all duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
          <div className="flex md:justify-end items-center gap-3 text-xs">
            <div className="px-3.5 py-2 rounded-xl bg-white/5 border border-white/10">
              <span className="text-slate-400">Gasto IA acumulado: </span>
              <strong className="text-lime-300">
                ${Number(queue?.total_ai_cost_usd || 0).toFixed(4)} USD
              </strong>
              <span className="text-slate-500 ml-1">
                ({Number(queue?.total_ai_tokens || 0).toLocaleString("es-PE")} tok)
              </span>
            </div>
          </div>
        </div>
      </header>

      {showPwdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-white">🔑 Cambiar contraseña</h3>
              <button
                onClick={() => setShowPwdModal(false)}
                className="text-slate-400 hover:text-white text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleChangePwd} className="space-y-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Contraseña actual</label>
                <input
                  type="password"
                  required
                  value={currPwd}
                  onChange={(e) => setCurrPwd(e.target.value)}
                  className="bens-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Nueva contraseña (mín. 8 caracteres)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  className="bens-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
              {pwdErr && <p className="text-xs text-rose-300">{pwdErr}</p>}
              {pwdMsg && <p className="text-xs text-emerald-300">{pwdMsg}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPwdModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/8 text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={pwdBusy}
                  className="btn-shine px-4 py-2 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#8cc63f] to-[#22d3ee] cursor-pointer"
                >
                  {pwdBusy ? "Guardando..." : "Guardar clave"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
