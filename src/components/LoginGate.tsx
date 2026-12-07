"use client";

import { useState, type FormEvent } from "react";
import { adminLogin } from "@/lib/adminApi";

export default function LoginGate({ onSuccess }: { onSuccess: () => void }) {
  const [email, setEmail] = useState("info@biomagnetismobens.pe");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    const res = await adminLogin(email.trim(), password);
    setBusy(false);
    if (res.ok) {
      onSuccess();
    } else {
      setError(res.error || "Credenciales incorrectas");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12 relative">
      <div className="bens-backdrop">
        <div className="bens-aurora" />
      </div>
      <div className="bens-grid" />

      <div className="w-full max-w-md glass-card p-8 relative">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-400/30 text-cyan-300 text-xs font-semibold mb-5">
          <span className="live-dot" />
          Acceso Protegido · Biomagnetismo Bens
        </div>

        <h1 className="text-3xl font-extrabold text-white tracking-tight">
          Panel <span className="text-gradient">Email Potencial</span>
        </h1>
        <p className="text-sm text-slate-400 mt-1.5 mb-6">
          Ingresa con tu correo de administrador para gestionar campañas, plantillas y envíos automáticos.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Correo electrónico
            </label>
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="info@biomagnetismobens.pe"
              className="bens-input w-full px-4 py-3 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Contraseña
            </label>
            <div className="relative">
              <input
                type={showPwd ? "text" : "password"}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="bens-input w-full px-4 py-3 pr-20 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-cyan-300 hover:text-cyan-200 cursor-pointer"
              >
                {showPwd ? "Ocultar" : "Ver"}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-shine w-full py-3.5 rounded-full font-bold text-sm text-slate-950 bg-gradient-to-r from-[#8cc63f] via-[#22d3ee] to-[#0093dd] shadow-lg shadow-cyan-500/25 cursor-pointer disabled:opacity-60"
          >
            {busy ? "Verificando acceso..." : "Ingresar al Panel →"}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-400">
          <span>🔒 Bcrypt + Token SHA-256 (12h)</span>
          <span>admin.biomagnetismobens.pe</span>
        </div>
      </div>
    </div>
  );
}
