import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/**
 * process-bens-prospecting-queue
 * Invocada cada 30 minutos por pg_cron (solo cuando la cola está activa).
 * Envía máximo 1 email por tick, respetando horario Lima, días laborables,
 * límite diario (máx 20/día) y prioridades de ciudad/distrito/categoría.
 */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function limaNow() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Lima",
    hour: "numeric",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
  return { hour, weekday };
}

Deno.serve(async (req: Request) => {
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  const { data: secretRow } = await supabase
    .from("internal_secrets")
    .select("value")
    .eq("name", "bens_cron_secret")
    .maybeSingle();
  const provided = req.headers.get("x-cron-secret") || "";
  if (!secretRow?.value || provided !== secretRow.value) {
    return json({ error: "Unauthorized" }, 401);
  }

  const setMessage = (last_message: string, extra: Record<string, unknown> = {}) =>
    supabase
      .from("bens_send_queue")
      .update({ last_message, updated_at: new Date().toISOString(), ...extra })
      .eq("id", 1);

  try {
    const { data: queue } = await supabase
      .from("bens_send_queue")
      .select("*")
      .eq("id", 1)
      .single();

    if (!queue?.active) return json({ skipped: "inactive" });

    const { hour, weekday } = limaNow();
    if (queue.solo_laborables && weekday === "Sun") {
      await setMessage(`En pausa: domingo. Se reanuda el lunes a las ${queue.hora_inicio}:00.`);
      return json({ skipped: "sunday" });
    }
    if (hour < queue.hora_inicio || hour >= queue.hora_fin) {
      await setMessage(`En pausa: fuera de horario (${queue.hora_inicio}:00 – ${queue.hora_fin}:00 hora Lima).`);
      return json({ skipped: "outside_hours" });
    }

    const { data: sentToday } = await supabase.rpc("bens_sent_today");
    if ((sentToday ?? 0) >= queue.daily_limit) {
      await setMessage(`Límite diario alcanzado (${sentToday}/${queue.daily_limit}). Se reanuda el siguiente día hábil.`);
      return json({ skipped: "daily_limit" });
    }

    const { data: pending } = await supabase.rpc("bens_pending_prospectos").limit(1);
    const next = pending?.[0];
    if (!next) {
      await setMessage("✅ Completado: no quedan empresas pendientes en el filtro actual.", {
        active: false,
        finished_at: new Date().toISOString(),
      });
      return json({ done: true });
    }

    const { data: claimed } = await supabase.rpc("bens_queue_claim_tick");
    if (!claimed) return json({ skipped: "locked" });

    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-bens-prospecting-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ prospecto_id: next.id, mode: "send" }),
    });
    const result = await res.json().catch(() => ({}));

    const loc = [next.distrito, next.ciudad].filter(Boolean).join(", ");
    const msg = result?.success
      ? `✅ Enviado a ${next.empresa} (${loc || "Perú"})${result.ia_used ? " ✨ IA" : ""} — ${(sentToday ?? 0) + 1}/${queue.daily_limit} hoy`
      : `❌ Error con ${next.empresa}: ${typeof result?.error === "string" ? result.error : JSON.stringify(result?.error ?? res.status)}`;
    await setMessage(msg);

    return json({ success: !!result?.success, empresa: next.empresa });
  } catch (error) {
    console.error("Queue error:", error);
    await setMessage(`Error interno: ${(error as Error).message}`);
    return json({ success: false, error: (error as Error).message }, 500);
  }
});
