export interface Prospecto {
  id: string;
  empresa: string;
  email: string;
  ciudad: string;
  distrito: string;
  categoria: string;
  contacto_nombre: string | null;
  contacto_cargo: string | null;
  sitio_web: string | null;
  telefono: string | null;
  notas: string | null;
  activo: boolean;
  created_at?: string;
}

export interface EmailLog {
  id: string;
  prospecto_id: string | null;
  empresa: string | null;
  email_to: string;
  email_cc: string[] | null;
  template_id: string | null;
  asunto: string;
  cuerpo_html: string | null;
  ia_used: boolean;
  ai_model: string | null;
  ai_tokens: number;
  ai_cost_usd: number;
  status: string;
  resend_id: string | null;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface ProspectoWithStatus extends Prospecto {
  last_sent_at: string | null;
  email_status: "pendiente" | "enviado" | "error" | "enviando" | "sin_email";
  can_send: boolean;
}

export interface TemplateImage {
  id: string;
  url: string;
  alt: string;
  link_url: string;
  position: "top" | "middle" | "bottom" | "inline";
  width: number;
}

export interface EmailTemplate {
  id: string;
  nombre: string;
  descripcion: string | null;
  is_default: boolean;
  asunto_base: string;
  cuerpo_base: string;
  firma_html: string;
  imagenes: TemplateImage[];
  updated_at: string;
}

export interface SendQueue {
  id: number;
  active: boolean;
  daily_limit: number;
  interval_minutes: number;
  hora_inicio: number;
  hora_fin: number;
  solo_laborables: boolean;
  enviar_lima: boolean;
  enviar_provincias: boolean;
  solo_distritos_prioritarios: boolean;
  active_template_id: string;
  cc_emails: string[];
  ia_enabled: boolean;
  ai_model: string;
  ia_custom_hint: string;
  prioridad_ciudades: string[];
  prioridad_distritos: string[];
  prioridad_categorias: string[];
  filtro_ciudad: string | null;
  filtro_distrito: string | null;
  filtro_categoria: string | null;
  started_at: string | null;
  stopped_at: string | null;
  finished_at: string | null;
  last_tick_at: string | null;
  last_message: string | null;
  total_ai_tokens: number;
  total_ai_cost_usd: number;
  updated_at: string;
}

export const AI_MODEL_OPTIONS = [
  {
    id: "gpt-4o-mini",
    label: "gpt-4o-mini (Por defecto)",
    cost1k: "~$0.12 USD / 1,000 emails",
    desc: "Equilibrio ideal · Español natural y muy económico",
  },
  {
    id: "gpt-4.1-nano",
    label: "gpt-4.1-nano (Ultra ahorro)",
    cost1k: "~$0.08 USD / 1,000 emails",
    desc: "El más ligero y rápido para retoques breves",
  },
  {
    id: "gpt-4.1-mini",
    label: "gpt-4.1-mini (Mayor detalle)",
    cost1k: "~$0.32 USD / 1,000 emails",
    desc: "Matices más elaborados por rubro",
  },
] as const;

export const SEND_INTERVAL_MIN = 30;
export const MAX_DAILY_LIMIT = 20;
