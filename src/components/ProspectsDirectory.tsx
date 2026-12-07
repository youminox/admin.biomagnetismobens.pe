"use client";

import { useMemo, useState, type FormEvent } from "react";
import { adminDb } from "@/lib/adminApi";
import { MAX_DAILY_LIMIT, SEND_INTERVAL_MIN, type ProspectoWithStatus, type SendQueue } from "@/lib/types";

export default function ProspectsDirectory({
  prospectos,
  loading,
  queue,
  onSetProspectos,
  onReload,
}: {
  prospectos: ProspectoWithStatus[];
  loading: boolean;
  queue: SendQueue | null;
  onSetProspectos: React.Dispatch<React.SetStateAction<ProspectoWithStatus[]>>;
  onReload: () => Promise<void>;
}) {
  const [filterStatus, setFilterStatus] = useState<"todos" | "pendiente" | "enviado" | "error">("todos");
  const [filterCiudad, setFilterCiudad] = useState("todos");
  const [filterDistrito, setFilterDistrito] = useState("todos");
  const [filterCategoria, setFilterCategoria] = useState("todos");
  const [groupBy, setGroupBy] = useState<"distrito" | "categoria" | "ciudad">("distrito");
  const [search, setSearch] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [visibleLimit, setVisibleLimit] = useState(20);

  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({
    empresa: "",
    email: "",
    ciudad: "Lima",
    distrito: "Santiago de Surco",
    categoria: "Servicios Corporativos",
    contacto_nombre: "",
    sitio_web: "",
  });
  const [addBusy, setAddBusy] = useState(false);
  const [addErr, setAddErr] = useState("");

  const ciudades = useMemo(
    () => Array.from(new Set(prospectos.map((p) => p.ciudad).filter(Boolean))).sort(),
    [prospectos]
  );
  const distritos = useMemo(
    () =>
      Array.from(
        new Set(
          prospectos
            .filter((p) => filterCiudad === "todos" || p.ciudad === filterCiudad)
            .map((p) => p.distrito)
            .filter(Boolean)
        )
      ).sort(),
    [prospectos, filterCiudad]
  );
  const categorias = useMemo(
    () => Array.from(new Set(prospectos.map((p) => p.categoria).filter(Boolean))).sort(),
    [prospectos]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prospectos.filter((p) => {
      if (filterStatus !== "todos" && p.email_status !== filterStatus) return false;
      if (filterCiudad !== "todos" && p.ciudad !== filterCiudad) return false;
      if (filterDistrito !== "todos" && p.distrito !== filterDistrito) return false;
      if (filterCategoria !== "todos" && p.categoria !== filterCategoria) return false;
      if (q) {
        const hay = `${p.empresa} ${p.email} ${p.distrito} ${p.ciudad} ${p.categoria}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [prospectos, filterStatus, filterCiudad, filterDistrito, filterCategoria, search]);

  const grouped = useMemo(() => {
    const map: Record<string, ProspectoWithStatus[]> = {};
    for (const p of filtered) {
      const key =
        groupBy === "categoria"
          ? p.categoria || "Sin categoría"
          : groupBy === "ciudad"
            ? p.ciudad || "Sin ciudad"
            : p.distrito
              ? `${p.distrito} (${p.ciudad})`
              : p.ciudad || "Sin distrito";
      if (!map[key]) map[key] = [];
      map[key].push(p);
    }
    return Object.entries(map).sort((a, b) => b[1].length - a[1].length);
  }, [filtered, groupBy]);

  const handleSendSingle = async (prospectoId: string) => {
    onSetProspectos((prev) =>
      prev.map((pp) => (pp.id === prospectoId ? { ...pp, email_status: "enviando" } : pp))
    );
    const { data, error } = await adminDb.functions.invoke("send-bens-prospecting-email", {
      body: { prospecto_id: prospectoId, mode: "send" },
    });
    if (!error && data?.success) {
      onSetProspectos((prev) =>
        prev.map((pp) =>
          pp.id === prospectoId
            ? { ...pp, email_status: "enviado", can_send: false, last_sent_at: new Date().toISOString() }
            : pp
        )
      );
      await onReload();
    } else {
      onSetProspectos((prev) =>
        prev.map((pp) => (pp.id === prospectoId ? { ...pp, email_status: "error" } : pp))
      );
      alert("Error al enviar: " + (error?.message || JSON.stringify(data?.error || "desconocido")));
    }
  };

  const handleSendGroupBatch = async (items: ProspectoWithStatus[], label: string) => {
    if (queue?.active) return;
    const first = items.find((i) => i.email_status === "pendiente");
    if (!first) return;

    const patch: Record<string, unknown> = {
      active: true,
      daily_limit: queue?.daily_limit || MAX_DAILY_LIMIT,
      started_at: new Date().toISOString(),
      stopped_at: null,
      finished_at: null,
      filtro_ciudad: groupBy === "ciudad" ? first.ciudad : null,
      filtro_distrito: groupBy === "distrito" ? first.distrito : null,
      filtro_categoria: groupBy === "categoria" ? first.categoria : null,
      last_message: `🚀 Lote iniciado (${label}). 1 email cada ${SEND_INTERVAL_MIN} min.`,
    };
    const pendingInGroup = items.filter((i) => i.email_status === "pendiente").length;
    if (
      !window.confirm(
        `¿Iniciar envío automático para las ${pendingInGroup} empresas pendientes de "${label}"?\n\n1 email cada ${SEND_INTERVAL_MIN} min · máx. ${MAX_DAILY_LIMIT}/día.`
      )
    ) {
      return;
    }
    await adminDb.from("bens_send_queue").update(patch).eq("id", 1);
    await onReload();
  };

  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAddBusy(true);
    setAddErr("");
    const { error } = await adminDb.from("bens_prospectos").insert({
      empresa: addForm.empresa,
      email: addForm.email,
      ciudad: addForm.ciudad,
      distrito: addForm.distrito,
      categoria: addForm.categoria,
      contacto_nombre: addForm.contacto_nombre || null,
      sitio_web: addForm.sitio_web || null,
    });
    setAddBusy(false);
    if (error) {
      setAddErr(error.message);
    } else {
      setShowAddModal(false);
      setAddForm({
        empresa: "",
        email: "",
        ciudad: "Lima",
        distrito: "Santiago de Surco",
        categoria: "Servicios Corporativos",
        contacto_nombre: "",
        sitio_web: "",
      });
      await onReload();
    }
  };

  const statusPill = (status: ProspectoWithStatus["email_status"]) => {
    switch (status) {
      case "enviado":
        return "bg-emerald-500/15 text-emerald-300 border-emerald-400/35";
      case "pendiente":
        return "bg-amber-500/15 text-amber-300 border-amber-400/35";
      case "error":
        return "bg-rose-500/15 text-rose-300 border-rose-400/35";
      case "enviando":
        return "bg-cyan-500/20 text-cyan-200 border-cyan-400/45";
      default:
        return "bg-slate-500/15 text-slate-300 border-slate-400/30";
    }
  };

  const shownGroups = grouped.slice(0, visibleLimit);

  return (
    <section className="glass-card p-6 mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-lg font-bold text-white">🏢 Directorio Categorizado de Empresas</h2>
          <p className="text-xs text-slate-400">
            Mostrando <strong className="text-cyan-300">{filtered.length}</strong> de {prospectos.length} empresas
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="btn-shine px-4 py-2 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#8cc63f] to-[#22d3ee] cursor-pointer"
        >
          + Agregar Empresa
        </button>
      </div>

      {/* Filtros */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 mb-5">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="🔍 Buscar empresa, email..."
          className="bens-input px-3 py-2 text-xs lg:col-span-2"
        />
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
          className="bens-input px-3 py-2 text-xs"
        >
          <option value="todos" className="bg-slate-900">Estado: Todos</option>
          <option value="pendiente" className="bg-slate-900">⏳ Pendientes</option>
          <option value="enviado" className="bg-slate-900">✅ Enviados</option>
          <option value="error" className="bg-slate-900">❌ Con Error</option>
        </select>
        <select
          value={filterCiudad}
          onChange={(e) => {
            setFilterCiudad(e.target.value);
            setFilterDistrito("todos");
          }}
          className="bens-input px-3 py-2 text-xs"
        >
          <option value="todos" className="bg-slate-900">Ciudad: Todas ({ciudades.length})</option>
          {ciudades.map((c) => (
            <option key={c} value={c} className="bg-slate-900">{c}</option>
          ))}
        </select>
        <select
          value={filterDistrito}
          onChange={(e) => setFilterDistrito(e.target.value)}
          className="bens-input px-3 py-2 text-xs"
        >
          <option value="todos" className="bg-slate-900">Distrito: Todos ({distritos.length})</option>
          {distritos.map((d) => (
            <option key={d} value={d} className="bg-slate-900">{d}</option>
          ))}
        </select>
        <select
          value={filterCategoria}
          onChange={(e) => setFilterCategoria(e.target.value)}
          className="bens-input px-3 py-2 text-xs"
        >
          <option value="todos" className="bg-slate-900">Categoría: Todas ({categorias.length})</option>
          {categorias.map((c) => (
            <option key={c} value={c} className="bg-slate-900">{c}</option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
        <span className="text-slate-400">Agrupar por:</span>
        {(["distrito", "categoria", "ciudad"] as const).map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGroupBy(g)}
            className={`px-3 py-1 rounded-full font-semibold border cursor-pointer transition ${
              groupBy === g
                ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                : "bg-white/5 border-white/10 text-slate-400 hover:text-white"
            }`}
          >
            {g === "distrito" ? "📍 Distrito" : g === "categoria" ? "🏷️ Categoría" : "🌆 Ciudad"}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-14 text-center text-sm text-slate-400">Cargando directorio...</div>
      ) : shownGroups.length === 0 ? (
        <div className="py-14 text-center text-sm text-slate-400 glass-sub">
          No hay empresas con los filtros seleccionados.
        </div>
      ) : (
        <div className="space-y-3">
          {shownGroups.map(([label, items], idx) => {
            const isOpen = expandedGroups[label] ?? idx < 2;
            const pendingInGroup = items.filter((i) => i.email_status === "pendiente").length;
            return (
              <div key={label} className="glass-sub overflow-hidden">
                <div
                  onClick={() => setExpandedGroups((prev) => ({ ...prev, [label]: !isOpen }))}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-white/4 cursor-pointer hover:bg-white/6 transition"
                >
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="text-xs text-slate-400">{isOpen ? "▼" : "▶"}</span>
                    <span className="text-sm font-bold text-white">{label}</span>
                    <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 text-[11px] font-bold">
                      {items.length}
                    </span>
                    {pendingInGroup > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 text-[11px] font-bold">
                        {pendingInGroup} pendientes
                      </span>
                    )}
                  </div>
                  {pendingInGroup > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(queue?.active)}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSendGroupBatch(items, label);
                      }}
                      className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 cursor-pointer disabled:opacity-40"
                    >
                      📤 Enviar Lote ({pendingInGroup})
                    </button>
                  )}
                </div>

                {isOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-950/50 text-slate-400 uppercase text-[10px]">
                        <tr>
                          <th className="px-4 py-2.5">Empresa</th>
                          <th className="px-4 py-2.5">Email</th>
                          <th className="px-4 py-2.5">Categoría</th>
                          <th className="px-4 py-2.5">Ubicación</th>
                          <th className="px-4 py-2.5 text-center">Estado</th>
                          <th className="px-4 py-2.5 text-center">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/8">
                        {items.slice(0, 120).map((p) => (
                          <tr key={p.id} className="hover:bg-white/4">
                            <td className="px-4 py-2.5 font-semibold text-white">
                              {p.empresa}
                              {p.sitio_web && (
                                <a
                                  href={p.sitio_web.startsWith("http") ? p.sitio_web : `https://${p.sitio_web}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="ml-2 text-[10px] text-cyan-400 hover:underline"
                                >
                                  web ↗
                                </a>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-cyan-300">{p.email}</td>
                            <td className="px-4 py-2.5 text-slate-300">{p.categoria}</td>
                            <td className="px-4 py-2.5 text-slate-400">
                              {[p.distrito, p.ciudad].filter(Boolean).join(", ")}
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <span
                                className={`inline-block px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${statusPill(
                                  p.email_status
                                )}`}
                              >
                                {p.email_status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              {p.can_send ? (
                                <button
                                  type="button"
                                  disabled={Boolean(queue?.active) || p.email_status === "enviando"}
                                  onClick={() => handleSendSingle(p.id)}
                                  className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-200 font-bold text-[11px] cursor-pointer disabled:opacity-40"
                                >
                                  {p.email_status === "enviando" ? "⏳" : "📤 Enviar"}
                                </button>
                              ) : (
                                <span className="text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {items.length > 120 && (
                      <p className="px-4 py-2 text-[11px] text-slate-400 bg-slate-950/30">
                        Mostrando los primeros 120 registros de este grupo ({items.length} en total). Usa el buscador para filtrar.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {grouped.length > visibleLimit && (
            <div className="text-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + 25)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/8 hover:bg-white/15 border border-white/15 text-cyan-200 cursor-pointer"
              >
                Mostrar más grupos ({grouped.length - visibleLimit} restantes)
              </button>
            </div>
          )}
        </div>
      )}

      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-white">➕ Agregar Empresa Prospecto</h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-white cursor-pointer">
                ✕
              </button>
            </div>
            <form onSubmit={handleAddSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                placeholder="Nombre de empresa"
                value={addForm.empresa}
                onChange={(e) => setAddForm({ ...addForm, empresa: e.target.value })}
                className="bens-input px-3 py-2 text-xs sm:col-span-2"
              />
              <input
                required
                type="email"
                placeholder="correo@empresa.pe"
                value={addForm.email}
                onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                className="bens-input px-3 py-2 text-xs sm:col-span-2"
              />
              <input
                required
                placeholder="Ciudad (ej. Lima, Arequipa)"
                value={addForm.ciudad}
                onChange={(e) => setAddForm({ ...addForm, ciudad: e.target.value })}
                className="bens-input px-3 py-2 text-xs"
              />
              <input
                placeholder="Distrito (ej. Santiago de Surco)"
                value={addForm.distrito}
                onChange={(e) => setAddForm({ ...addForm, distrito: e.target.value })}
                className="bens-input px-3 py-2 text-xs"
              />
              <input
                required
                placeholder="Categoría (ej. Clínicas y Salud)"
                value={addForm.categoria}
                onChange={(e) => setAddForm({ ...addForm, categoria: e.target.value })}
                className="bens-input px-3 py-2 text-xs sm:col-span-2"
              />
              <input
                placeholder="Contacto (opcional)"
                value={addForm.contacto_nombre}
                onChange={(e) => setAddForm({ ...addForm, contacto_nombre: e.target.value })}
                className="bens-input px-3 py-2 text-xs"
              />
              <input
                placeholder="Sitio web (opcional)"
                value={addForm.sitio_web}
                onChange={(e) => setAddForm({ ...addForm, sitio_web: e.target.value })}
                className="bens-input px-3 py-2 text-xs"
              />
              {addErr && <p className="text-xs text-rose-300 sm:col-span-2">{addErr}</p>}
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl text-xs bg-white/8 text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={addBusy}
                  className="btn-shine px-4 py-2 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-[#8cc63f] to-[#22d3ee] cursor-pointer"
                >
                  {addBusy ? "Guardando..." : "Guardar Empresa"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
