"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { adminDb } from "@/lib/adminApi";
import {
  MAX_DAILY_LIMIT,
  SEND_INTERVAL_MIN,
  type ProspectoWithStatus,
  type SendQueue,
} from "@/lib/types";

const DEFAULT_LIMA_DISTRICTS = [
  "Santiago de Surco",
  "La Molina",
  "San Borja",
  "Miraflores",
];

function isLimaCity(ciudad: string | null | undefined): boolean {
  return ciudad === "Lima" || ciudad === "Callao";
}

export default function QueueAndPriorityCard({
  queue,
  sentToday,
  prospectos,
  loading,
  onReload,
}: {
  queue: SendQueue | null;
  sentToday: number;
  prospectos: ProspectoWithStatus[];
  loading: boolean;
  onReload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [limitInput, setLimitInput] = useState(MAX_DAILY_LIMIT);
  const touchedRef = useRef(false);
  const [showPriorityEditor, setShowPriorityEditor] = useState(false);

  const [prioCiudades, setPrioCiudades] = useState<string[]>(["Lima"]);
  const [prioDistritos, setPrioDistritos] = useState<string[]>(DEFAULT_LIMA_DISTRICTS);
  const [prioCategorias, setPrioCategorias] = useState<string[]>([]);
  const [nextInQueue, setNextInQueue] = useState<
    Array<{ id: string; empresa: string; ciudad: string; distrito: string; categoria: string }>
  >([]);

  const enviarLima = queue?.enviar_lima ?? true;
  const enviarProvincias = queue?.enviar_provincias ?? false;
  const soloDistritosPrioritarios = queue?.solo_distritos_prioritarios ?? true;

  useEffect(() => {
    if (!queue) return;
    if (queue.active || !touchedRef.current) setLimitInput(queue.daily_limit || MAX_DAILY_LIMIT);
    setPrioCiudades(queue.prioridad_ciudades || []);
    setPrioDistritos(queue.prioridad_distritos || []);
    setPrioCategorias(queue.prioridad_categorias || []);
  }, [queue]);

  const loadNextPreview = async () => {
    const { data } = await adminDb.rpc("bens_pending_prospectos", { p_limit: 5 });
    if (Array.isArray(data)) {
      setNextInQueue(data.slice(0, 5));
    }
  };

  useEffect(() => {
    loadNextPreview();
  }, [queue, prospectos.length]);

  const availableCiudades = useMemo(
    () => Array.from(new Set(prospectos.map((p) => p.ciudad).filter(Boolean))).sort(),
    [prospectos]
  );
  const availableDistritos = useMemo(
    () => Array.from(new Set(prospectos.map((p) => p.distrito).filter(Boolean))).sort(),
    [prospectos]
  );
  const availableCategorias = useMemo(
    () => Array.from(new Set(prospectos.map((p) => p.categoria).filter(Boolean))).sort(),
    [prospectos]
  );

  const limaDistrictStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of prospectos) {
      if (p.email_status !== "pendiente") continue;
      if (!isLimaCity(p.ciudad) || !p.distrito) continue;
      counts.set(p.distrito, (counts.get(p.distrito) || 0) + 1);
    }
    const entries = Array.from(counts.entries()).filter(
      ([dist, count]) => count >= 10 || prioDistritos.includes(dist) || DEFAULT_LIMA_DISTRICTS.includes(dist)
    );
    return entries.sort((a, b) => {
      const aIdx = prioDistritos.indexOf(a[0]);
      const bIdx = prioDistritos.indexOf(b[0]);
      if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
      if (aIdx !== -1) return -1;
      if (bIdx !== -1) return 1;
      return b[1] - a[1];
    });
  }, [prospectos, prioDistritos]);

  const scopeCounts = useMemo(() => {
    let limaMarked = 0;
    let limaAll = 0;
    let provincias = 0;
    for (const p of prospectos) {
      if (p.email_status !== "pendiente") continue;
      if (isLimaCity(p.ciudad)) {
        limaAll++;
        if (prioDistritos.includes(p.distrito)) limaMarked++;
      } else {
        provincias++;
      }
    }
    return { limaMarked, limaAll, provincias };
  }, [prospectos, prioDistritos]);

  const pendingCount = useMemo(() => {
    return prospectos.filter((p) => {
      if (p.email_status !== "pendiente") return false;
      const inLima = isLimaCity(p.ciudad);
      if (inLima) {
        if (!enviarLima) return false;
        if (soloDistritosPrioritarios && !prioDistritos.includes(p.distrito)) return false;
      } else {
        if (!enviarProvincias) return false;
      }
      if (queue?.filtro_ciudad && p.ciudad !== queue.filtro_ciudad) return false;
      if (queue?.filtro_distrito && p.distrito !== queue.filtro_distrito) return false;
      if (queue?.filtro_categoria && p.categoria !== queue.filtro_categoria) return false;
      return true;
    }).length;
  }, [prospectos, queue, enviarLima, enviarProvincias, soloDistritosPrioritarios, prioDistritos]);

  const etaText = useMemo(() => {
    const limit = queue?.active ? queue.daily_limit : limitInput;
    if (!limit || pendingCount === 0) return "";
    const leftToday = Math.max(0, limit - sentToday);
    if (pendingCount <= leftToday) return `≈ hoy (${pendingCount * SEND_INTERVAL_MIN} min aprox.)`;
    const days = 1 + Math.ceil((pendingCount - leftToday) / limit);
    return `≈ ${days} días hábiles (${limit}/día)`;
  }, [queue, limitInput, pendingCount, sentToday]);

  const togglePriority = (list: string[], setList: (v: string[]) => void, item: string) => {
    if (list.includes(item)) setList(list.filter((x) => x !== item));
    else setList([...list, item]);
  };

  const handleUpdateQueuePatch = async (patch: Record<string, unknown>) => {
    setBusy(true);
    await adminDb.from("bens_send_queue").update(patch).eq("id", 1);
    setBusy(false);
    await onReload();
    await loadNextPreview();
  };

  const handleToggleLimaDistrict = async (distrito: string) => {
    const next = prioDistritos.includes(distrito)
      ? prioDistritos.filter((x) => x !== distrito)
      : [...prioDistritos, distrito];
    setPrioDistritos(next);
    await handleUpdateQueuePatch({ prioridad_distritos: next });
  };

  const handleResetDefaultLimaDistricts = async () => {
    setPrioDistritos(DEFAULT_LIMA_DISTRICTS);
    await handleUpdateQueuePatch({
      enviar_lima: true,
      solo_distritos_prioritarios: true,
      prioridad_distritos: DEFAULT_LIMA_DISTRICTS,
    });
  };

  const handleSavePriorities = async () => {
    setBusy(true);
    await adminDb
      .from("bens_send_queue")
      .update({
        prioridad_ciudades: prioCiudades,
        prioridad_distritos: prioDistritos,
        prioridad_categorias: prioCategorias,
      })
      .eq("id", 1);
    setBusy(false);
    await onReload();
    await loadNextPreview();
  };

  const handleClearBatchFilters = async () => {
    setBusy(true);
    await adminDb
      .from("bens_send_queue")
      .update({
        filtro_ciudad: null,
        filtro_distrito: null,
        filtro_categoria: null,
      })
      .eq("id", 1);
    setBusy(false);
    await onReload();
  };

  const handleStartQueue = async () => {
    const limit = Math.min(MAX_DAILY_LIMIT, Math.max(1, Math.round(limitInput || MAX_DAILY_LIMIT)));
    if (pendingCount === 0) return;
    const ok = window.confirm(
      `Se enviarán ${pendingCount} emails pendientes desde el servidor.\n\n` +
        `• 1 email cada ${SEND_INTERVAL_MIN} minutos\n` +
        `• Máximo ${limit} por día\n` +
        `• Lunes a sábado, ${queue?.hora_inicio ?? 8}:00 – ${queue?.hora_fin ?? 18}:00 (hora Lima)\n\n` +
        `Puedes cerrar el navegador; la cola continúa en Supabase.\n¿Iniciar envío automático?`
    );
    if (!ok) return;
    setBusy(true);
    await adminDb
      .from("bens_send_queue")
      .update({
        active: true,
        daily_limit: limit,
        started_at: new Date().toISOString(),
        stopped_at: null,
        finished_at: null,
        last_message: `🚀 Cola iniciada. El primer envío sale en menos de ${SEND_INTERVAL_MIN} minutos.`,
      })
      .eq("id", 1);
    touchedRef.current = false;
    setBusy(false);
    await onReload();
  };

  const handleStopQueue = async () => {
    if (!window.confirm("¿Detener el envío automático? Podrás reanudarlo luego sin repetir envíos.")) return;
    setBusy(true);
    await adminDb
      .from("bens_send_queue")
      .update({
        active: false,
        stopped_at: new Date().toISOString(),
        last_message: "⏹ Detenido manualmente.",
      })
      .eq("id", 1);
    setBusy(false);
    await onReload();
  };

  const activeScopeBadges = [
    queue?.filtro_ciudad ? `Ciudad: ${queue.filtro_ciudad}` : null,
    queue?.filtro_distrito ? `Distrito: ${queue.filtro_distrito}` : null,
    queue?.filtro_categoria ? `Categoría: ${queue.filtro_categoria}` : null,
  ].filter(Boolean) as string[];

  return (
    <section
      className={`glass-card p-6 mb-6 ${
        queue?.active ? "border-emerald-400/45 bg-emerald-950/20" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            {queue?.active ? "🟢 Envío automático en curso" : "🚀 Cola Automática & Prioridades"}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            1 email cada {SEND_INTERVAL_MIN} minutos · máx. {MAX_DAILY_LIMIT}/día · Lun–Sáb {queue?.hora_inicio ?? 8}:00–
            {queue?.hora_fin ?? 18}:00 (hora Lima) · puedes cerrar el navegador.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowPriorityEditor((v) => !v)}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/8 hover:bg-cyan-500/20 border border-white/15 text-cyan-200 transition cursor-pointer"
          >
            🎯 {showPriorityEditor ? "Ocultar Prioridades" : "Priorizar Distritos / Categorías"}
          </button>

          <label className="text-xs text-slate-300 flex items-center gap-1.5">
            Límite/día:
            <input
              type="number"
              min={1}
              max={MAX_DAILY_LIMIT}
              value={limitInput}
              disabled={Boolean(queue?.active) || busy}
              onChange={(e) => {
                touchedRef.current = true;
                setLimitInput(Number(e.target.value));
              }}
              className="bens-input w-16 px-2.5 py-1.5 text-xs text-center"
            />
          </label>

          {queue?.active ? (
            <button
              type="button"
              onClick={handleStopQueue}
              disabled={busy}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-60"
            >
              ⏹ Detener envío
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartQueue}
              disabled={busy || loading || pendingCount === 0}
              className="btn-shine px-5 py-2.5 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#8cc63f] via-[#22d3ee] to-[#0093dd] cursor-pointer disabled:opacity-50"
            >
              📤 Iniciar envío automático ({loading ? "…" : pendingCount})
            </button>
          )}
        </div>
      </div>

      {/* Control directo: Lima / Provincias + Distritos iniciales de Lima */}
      <div className="mt-4 p-4 rounded-2xl bg-slate-950/45 border border-white/10 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-white">🌎 Destino de envíos (Lima / Provincias)</p>
            <p className="text-[11px] text-slate-400">
              Activa o desactiva cada zona. Mientras <strong>Provincias</strong> esté apagado, ningún correo saldrá fuera de Lima.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleUpdateQueuePatch({ enviar_lima: !enviarLima })}
              className={`px-4 py-2 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-2 disabled:opacity-60 ${
                enviarLima
                  ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-100 shadow-md shadow-emerald-500/15"
                  : "bg-white/5 border-white/15 text-slate-400 hover:text-white"
              }`}
            >
              <span>🏙️ Lima</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                  enviarLima ? "bg-emerald-400 text-slate-950" : "bg-white/10 text-slate-400"
                }`}
              >
                {enviarLima ? "ACTIVO" : "INACTIVO"}
              </span>
              <span className="text-[11px] opacity-80">
                ({soloDistritosPrioritarios ? scopeCounts.limaMarked : scopeCounts.limaAll})
              </span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => handleUpdateQueuePatch({ enviar_provincias: !enviarProvincias })}
              className={`px-4 py-2 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-2 disabled:opacity-60 ${
                enviarProvincias
                  ? "bg-cyan-500/20 border-cyan-400/60 text-cyan-100 shadow-md shadow-cyan-500/15"
                  : "bg-white/5 border-white/15 text-slate-400 hover:text-white"
              }`}
            >
              <span>🗺️ Provincias</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                  enviarProvincias ? "bg-cyan-300 text-slate-950" : "bg-white/10 text-slate-400"
                }`}
              >
                {enviarProvincias ? "ACTIVO" : "INACTIVO"}
              </span>
              <span className="text-[11px] opacity-80">({scopeCounts.provincias})</span>
            </button>
          </div>
        </div>

        {!enviarLima && !enviarProvincias && (
          <div className="px-3.5 py-2 rounded-xl bg-amber-500/12 border border-amber-400/35 text-xs text-amber-200">
            ⚠️ Activa <strong>Lima</strong> y/o <strong>Provincias</strong> para habilitar la cola de envíos.
          </div>
        )}

        {enviarLima && (
          <div className="pt-3 border-t border-white/10 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-lime-300">
                  📍 Distritos de Lima ({prioDistritos.length} marcados)
                </span>
                <div className="inline-flex rounded-full bg-slate-950/70 border border-white/10 p-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUpdateQueuePatch({ solo_distritos_prioritarios: true })}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                      soloDistritosPrioritarios
                        ? "bg-lime-400 text-slate-950 font-bold"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Solo marcados
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUpdateQueuePatch({ solo_distritos_prioritarios: false })}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                      !soloDistritosPrioritarios
                        ? "bg-cyan-400 text-slate-950 font-bold"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Todo Lima (marcados primero)
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleResetDefaultLimaDistricts}
                className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 hover:underline cursor-pointer"
              >
                ↺ Restaurar 4 iniciales (Surco, La Molina, San Borja, Miraflores)
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
              {limaDistrictStats.map(([dist, count]) => {
                const idx = prioDistritos.indexOf(dist);
                const selected = idx !== -1;
                return (
                  <button
                    key={dist}
                    type="button"
                    disabled={busy}
                    onClick={() => handleToggleLimaDistrict(dist)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer disabled:opacity-60 ${
                      selected
                        ? "bg-lime-500/25 border-lime-400 text-lime-100"
                        : "bg-white/5 border-white/10 text-slate-400 hover:text-white hover:border-white/25"
                    }`}
                  >
                    {selected ? `#${idx + 1} ✓ ` : "+ "}
                    {dist} <span className="opacity-75">({count})</span>
                  </button>
                );
              })}
            </div>

            {soloDistritosPrioritarios && prioDistritos.length === 0 && (
              <p className="text-[11px] text-amber-300">
                Marca al menos un distrito de Lima o cambia a &quot;Todo Lima&quot;.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Scope activo si se filtró por lote */}
      {activeScopeBadges.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">Lote activo:</span>
          {activeScopeBadges.map((b) => (
            <span
              key={b}
              className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200 font-semibold"
            >
              {b}
            </span>
          ))}
          {!queue?.active && (
            <button
              type="button"
              onClick={handleClearBatchFilters}
              className="text-xs text-cyan-300 hover:underline cursor-pointer"
            >
              Quitar filtro de lote
            </button>
          )}
        </div>
      )}

      {/* Meta info */}
      <div className="mt-4 flex flex-wrap gap-4 text-xs text-slate-300">
        <span>
          📨 Hoy: <strong className="text-white">{sentToday}</strong> / {queue?.daily_limit ?? MAX_DAILY_LIMIT}
        </span>
        <span>
          ⏳ Pendientes en cola: <strong className="text-amber-300">{pendingCount}</strong>
        </span>
        {etaText && (
          <span>
            🗓 Estimado: <strong className="text-cyan-300">{etaText}</strong>
          </span>
        )}
      </div>

      <div className="mt-2.5 text-xs text-slate-400">
        <strong className="text-slate-200">Próximas en salir:</strong>{" "}
        {nextInQueue.length === 0
          ? "Ninguna pendiente con el filtro actual"
          : nextInQueue.map((n) => `${n.empresa} (${n.distrito || n.ciudad})`).join(" → ")}
      </div>

      {queue?.last_message && (
        <div className="mt-3 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-200">
          <strong className="text-cyan-300">Último estado:</strong> {queue.last_message}
          {queue.last_tick_at && (
            <span className="text-slate-400 ml-2">
              · {new Date(queue.last_tick_at).toLocaleString("es-PE")}
            </span>
          )}
        </div>
      )}

      {/* Editor de Prioridades */}
      {showPriorityEditor && (
        <div className="mt-5 pt-5 border-t border-white/10 space-y-4">
          <p className="text-xs text-slate-300">
            Haz clic en los chips para elegir qué <strong>ciudades, distritos y categorías</strong> se envían primero (en el orden seleccionado).
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="glass-sub p-3.5">
              <h4 className="text-xs font-bold text-cyan-300 uppercase tracking-wider mb-2">
                1. Ciudades Prioritarias ({prioCiudades.length})
              </h4>
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                {availableCiudades.map((c) => {
                  const idx = prioCiudades.indexOf(c);
                  const active = idx !== -1;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => togglePriority(prioCiudades, setPrioCiudades, c)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                        active
                          ? "bg-cyan-500/25 border-cyan-400 text-cyan-100"
                          : "bg-white/5 border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      {active ? `#${idx + 1} ` : ""}
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="glass-sub p-3.5">
              <h4 className="text-xs font-bold text-lime-300 uppercase tracking-wider mb-2">
                2. Distritos Prioritarios ({prioDistritos.length})
              </h4>
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                {availableDistritos.map((d) => {
                  const idx = prioDistritos.indexOf(d);
                  const active = idx !== -1;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => togglePriority(prioDistritos, setPrioDistritos, d)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                        active
                          ? "bg-lime-500/25 border-lime-400 text-lime-100"
                          : "bg-white/5 border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      {active ? `#${idx + 1} ` : ""}
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="glass-sub p-3.5">
              <h4 className="text-xs font-bold text-violet-300 uppercase tracking-wider mb-2">
                3. Categorías Prioritarias ({prioCategorias.length})
              </h4>
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                {availableCategorias.map((cat) => {
                  const idx = prioCategorias.indexOf(cat);
                  const active = idx !== -1;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => togglePriority(prioCategorias, setPrioCategorias, cat)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                        active
                          ? "bg-violet-500/25 border-violet-400 text-violet-100"
                          : "bg-white/5 border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      {active ? `#${idx + 1} ` : ""}
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-400">
              <strong className="text-slate-200">Próximas en salir:</strong>{" "}
              {nextInQueue.length === 0
                ? "Ninguna pendiente"
                : nextInQueue.map((n) => `${n.empresa} (${n.distrito || n.ciudad})`).join(" → ")}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleSavePriorities}
              className="btn-shine px-4 py-2 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#8cc63f] to-[#22d3ee] cursor-pointer"
            >
              {busy ? "Guardando..." : "💾 Guardar Prioridades"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
