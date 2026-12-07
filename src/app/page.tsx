"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ADMIN_UNAUTHORIZED_EVENT,
  adminDb,
  adminValidateSession,
  clearAdminSession,
} from "@/lib/adminApi";
import type {
  EmailLog,
  EmailTemplate,
  Prospecto,
  ProspectoWithStatus,
  SendQueue,
} from "@/lib/types";
import LoginGate from "@/components/LoginGate";
import DashboardHeader from "@/components/DashboardHeader";
import StatsStrip from "@/components/StatsStrip";
import ConfigAndTestCard from "@/components/ConfigAndTestCard";
import TemplateStudioCard from "@/components/TemplateStudioCard";
import QueueAndPriorityCard from "@/components/QueueAndPriorityCard";
import ProspectsDirectory from "@/components/ProspectsDirectory";
import RecentLogsCard from "@/components/RecentLogsCard";

export default function AdminHomePage() {
  const [authState, setAuthState] = useState<"checking" | "guest" | "authed">("checking");
  const [loading, setLoading] = useState(true);

  const [prospectos, setProspectos] = useState<ProspectoWithStatus[]>([]);
  const [logs, setLogs] = useState<EmailLog[]>([]);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [queue, setQueue] = useState<SendQueue | null>(null);
  const [sentToday, setSentToday] = useState(0);

  useEffect(() => {
    let mounted = true;
    adminValidateSession().then((ok) => {
      if (mounted) setAuthState(ok ? "authed" : "guest");
    });

    const onUnauthorized = () => {
      clearAdminSession();
      setAuthState("guest");
    };
    window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized);
    return () => {
      mounted = false;
      window.removeEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized);
    };
  }, []);

  const fetchAllData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);

    async function fetchPaged<T>(
      build: (
        from: number,
        to: number
      ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
    ) {
      const out: T[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await build(from, from + 999);
        if (error) return { data: out, error };
        out.push(...(data || []));
        if (!data || data.length < 1000) return { data: out, error: null };
      }
    }

    const [pRes, lRes, tRes, qRes, todayRes] = await Promise.all([
      fetchPaged<Prospecto>((from, to) =>
        adminDb
          .from("bens_prospectos")
          .select("id, empresa, email, ciudad, distrito, categoria, contacto_nombre, contacto_cargo, sitio_web, telefono, notas, activo")
          .eq("activo", true)
          .order("ciudad", { ascending: true })
          .order("distrito", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to)
      ),
      fetchPaged<EmailLog>((from, to) =>
        adminDb
          .from("bens_email_log")
          .select("*")
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)
      ),
      adminDb.from("bens_email_templates").select("*").order("is_default", { ascending: false }),
      adminDb.from("bens_send_queue").select("*").eq("id", 1).maybeSingle(),
      adminDb.rpc("bens_sent_today"),
    ]);

    const logRows = (lRes.data || []) as EmailLog[];
    setLogs(logRows);
    if (Array.isArray(tRes.data)) setTemplates(tRes.data as EmailTemplate[]);
    if (qRes.data) setQueue(qRes.data as SendQueue);
    setSentToday(typeof todayRes.data === "number" ? todayRes.data : 0);

    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

    const enriched: ProspectoWithStatus[] = ((pRes.data || []) as Prospecto[]).map((p) => {
      const hasEmail = Boolean(p.email && p.email.trim());
      const emailNorm = hasEmail ? p.email.trim().toLowerCase() : "";
      const sentLogs = logRows.filter(
        (l) =>
          l.status === "sent" &&
          (l.prospecto_id === p.id || (emailNorm !== "" && (l.email_to || "").trim().toLowerCase() === emailNorm))
      );
      const lastSent = sentLogs[0] || null;
      const lastSentDate = lastSent?.sent_at ? new Date(lastSent.sent_at) : null;
      const canSend = hasEmail && (!lastSentDate || lastSentDate < oneYearAgo);

      const errorLogs = logRows.filter((l) => l.prospecto_id === p.id && l.status === "error");
      const hasError =
        errorLogs.length > 0 && (!lastSent || new Date(errorLogs[0].created_at) > new Date(lastSent.created_at));

      let emailStatus: ProspectoWithStatus["email_status"] = "pendiente";
      if (!hasEmail) emailStatus = "sin_email";
      else if (lastSentDate && lastSentDate >= oneYearAgo) emailStatus = "enviado";
      else if (hasError) emailStatus = "error";

      return {
        ...p,
        last_sent_at: lastSent?.sent_at || null,
        email_status: emailStatus,
        can_send: canSend,
      };
    });

    setProspectos(enriched);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (authState === "authed") {
      fetchAllData();
    }
  }, [authState, fetchAllData]);

  useEffect(() => {
    if (authState !== "authed" || !queue?.active) return;
    const timer = setInterval(() => {
      fetchAllData(true);
    }, 30000);
    return () => clearInterval(timer);
  }, [authState, queue?.active, fetchAllData]);

  const stats = useMemo(() => {
    const total = prospectos.length;
    const lima = prospectos.filter((p) => p.ciudad === "Lima" || p.ciudad === "Callao").length;
    const provincias = total - lima;
    const enviados = prospectos.filter((p) => p.email_status === "enviado").length;
    const pendientes = prospectos.filter((p) => p.email_status === "pendiente").length;
    const errores = prospectos.filter((p) => p.email_status === "error").length;
    return { total, lima, provincias, enviados, pendientes, errores };
  }, [prospectos]);

  if (authState === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="bens-backdrop"><div className="bens-aurora" /></div>
        <div className="text-sm text-cyan-300 font-semibold">Verificando sesión segura...</div>
      </div>
    );
  }

  if (authState === "guest") {
    return <LoginGate onSuccess={() => setAuthState("authed")} />;
  }

  return (
    <div className="min-h-screen py-8 px-4 sm:px-6 relative">
      <div className="bens-backdrop">
        <div className="bens-aurora" />
      </div>
      <div className="bens-grid" />

      <main className="max-w-7xl mx-auto">
        <DashboardHeader
          queue={queue}
          sentToday={sentToday}
          loading={loading}
          onRefresh={() => fetchAllData()}
          onLoggedOut={() => setAuthState("guest")}
        />

        <StatsStrip stats={stats} loading={loading} />

        <ConfigAndTestCard queue={queue} onQueueUpdated={() => fetchAllData(true)} />

        <TemplateStudioCard
          templates={templates}
          queue={queue}
          prospectos={prospectos}
          onReload={() => fetchAllData(true)}
        />

        <QueueAndPriorityCard
          queue={queue}
          sentToday={sentToday}
          prospectos={prospectos}
          loading={loading}
          onReload={() => fetchAllData(true)}
        />

        <ProspectsDirectory
          prospectos={prospectos}
          loading={loading}
          queue={queue}
          onSetProspectos={setProspectos}
          onReload={() => fetchAllData(true)}
        />

        <RecentLogsCard logs={logs} />
      </main>
    </div>
  );
}
