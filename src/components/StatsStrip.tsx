"use client";

export default function StatsStrip({
  stats,
  loading,
}: {
  stats: {
    total: number;
    lima: number;
    provincias: number;
    enviados: number;
    pendientes: number;
    errores: number;
  };
  loading: boolean;
}) {
  const items = [
    { label: "Total Empresas", value: stats.total, icon: "🏢", accent: "from-cyan-400 to-blue-500", text: "text-cyan-300" },
    { label: "Lima / Callao", value: stats.lima, icon: "📍", accent: "from-sky-400 to-indigo-500", text: "text-sky-300" },
    { label: "Provincias", value: stats.provincias, icon: "🇵🇪", accent: "from-violet-400 to-fuchsia-500", text: "text-violet-300" },
    { label: "Enviados", value: stats.enviados, icon: "✅", accent: "from-emerald-400 to-lime-400", text: "text-emerald-300" },
    { label: "Pendientes", value: stats.pendientes, icon: "⏳", accent: "from-amber-300 to-orange-400", text: "text-amber-300" },
    { label: "Con Error", value: stats.errores, icon: "❌", accent: "from-rose-400 to-red-500", text: "text-rose-300" },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
      {items.map((item) => (
        <div key={item.label} className="glass-card p-4 relative overflow-hidden">
          <div className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${item.accent}`} />
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {item.icon} {item.label}
          </p>
          <p className={`text-2xl sm:text-3xl font-extrabold mt-1.5 ${item.text}`}>
            {loading ? "—" : item.value.toLocaleString("es-PE")}
          </p>
        </div>
      ))}
    </div>
  );
}
