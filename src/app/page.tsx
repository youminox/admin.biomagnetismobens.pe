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

    async function fetchProspectosParallel(): Promise<Prospecto[]> {
      const first = await adminDb
        .from("bens_prospectos")
        .select(
          "id, empresa, email, ciudad, distrito, categoria, contacto_nombre, sitio_web, activo",
          { count: "exact" }
        )
        .eq("activo", true)
        .order("ciudad", { ascending: true })
        .order("distrito", { ascending: true })
        .order("id", { ascending: true })
        .range(0, 999);

      const out: Prospecto[] = [...((first.data || []) as Prospecto[])];
      const total = typeof first.count === "number" ? first.count : out.length;
      if (total <= 1000 || out.length < 1000) return out;

      const ranges: Array<[number, number]> = [];
      for (let from = 1000; from < total; from += 1000) {
        ranges.push([from, from + 999]);
      }

      for (let i = 0; i < ranges.length; i += 5) {
        const chunk = ranges.slice(i, i + 5);
        const results = await Promise.all(
          chunk.map(([from, to]) =>
            adminDb
              .from("bens_prospectos")
              .select("id, empresa, email, ciudad, distrito, categoria, contacto_nombre, sitio_web, activo")
              .eq("activo", true)
              .order("ciudad", { ascending: true })
              .order("distrito", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to)
          )
        );
        for (const r of results) {
          if (Array.isArray(r.data)) out.push(...(r.data as Prospecto[]));
        }
      }
      return out;
    }

    async function fetchRecentLogs(): Promise<EmailLog[]> {
      const { data } = await adminDb
        .from("bens_email_log")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(0, 999);
      return (data || []) as EmailLog[];
    }

    const [pRows, logRows, tRes, qRes, todayRes] = await Promise.all([
      fetchProspectosParallel(),
      fetchRecentLogs(),
      adminDb.from("bens_email_templates").select("*").order("is_default", { ascending: false }),
      adminDb.from("bens_send_queue").select("*").eq("id", 1).maybeSingle(),
      adminDb.rpc("bens_sent_today"),
    ]);

    setLogs(logRows);
    if (Array.isArray(tRes.data)) setTemplates(tRes.data as EmailTemplate[]);
    if (qRes.data) setQueue(qRes.data as SendQueue);
    setSentToday(typeof todayRes.data === "number" ? todayRes.data : 0);

    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

    // Pre-indexar logs en O(M) para cruzar 13,000+ prospectos instantáneamente
    const sentByProspecto = new Map<string, EmailLog>();
    const sentByEmail = new Map<string, EmailLog>();
    const errByProspecto = new Map<string, EmailLog>();

    for (const l of logRows) {
      if (l.status === "sent") {
        if (l.prospecto_id && !sentByProspecto.has(l.prospecto_id)) {
          sentByProspecto.set(l.prospecto_id, l);
        }
        const em = (l.email_to || "").trim().toLowerCase();
        if (em && !sentByEmail.has(em)) {
          sentByEmail.set(em, l);
        }
      } else if (l.status === "error" && l.prospecto_id && !errByProspecto.has(l.prospecto_id)) {
        errByProspecto.set(l.prospecto_id, l);
      }
    }

    const enriched: ProspectoWithStatus[] = pRows.map((p) => {
      const hasEmail = Boolean(p.email && p.email.trim());
      const emailNorm = hasEmail ? p.email.trim().toLowerCase() : "";
      const lastSent = sentByProspecto.get(p.id) || (emailNorm ? sentByEmail.get(emailNorm) : undefined) || null;
      const lastSentDate = lastSent?.sent_at ? new Date(lastSent.sent_at) : null;
      const canSend = hasEmail && (!lastSentDate || lastSentDate < oneYearAgo);

      const lastErr = errByProspecto.get(p.id);
      const hasError = Boolean(
        lastErr && (!lastSent || new Date(lastErr.created_at) > new Date(lastSent.created_at))
      );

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

        <QueueAndPriorityCard
          queue={queue}
          sentToday={sentToday}
          prospectos={prospectos}
          loading={loading}
          onReload={() => fetchAllData(true)}
        />

        <ConfigAndTestCard queue={queue} onQueueUpdated={() => fetchAllData(true)} />

        <TemplateStudioCard
          templates={templates}
          queue={queue}
          prospectos={prospectos}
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
