export function nowIso(): string {
  return new Date().toISOString();
}

export function addDaysIso(baseDateIso: string | null | undefined, days: number): string {
  const now = new Date();
  let start = now;
  if (baseDateIso) {
    const parsed = new Date(baseDateIso);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()) {
      start = parsed;
    }
  }
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function daysRemaining(expiresAt: string | null | undefined): number | null {
  if (!expiresAt) return null;
  const exp = new Date(expiresAt).getTime();
  if (Number.isNaN(exp)) return null;
  return Math.ceil((exp - Date.now()) / (24 * 60 * 60 * 1000));
}

export function slugify(input: string): string {
  return (
    input
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "perfil"
  );
}

export async function generateUniqueSlug(db: D1Database, baseText: string): Promise<string> {
  const base = slugify(baseText);
  const reserved = new Set([
    "api",
    "auth",
    "admin",
    "panel",
    "llavero",
    "directorio",
    "media",
    "cortesia",
    "activar-llavero",
    "css",
    "js",
  ]);
  const safeBase = reserved.has(base) ? `${base}-dc` : base;

  const existing = await db
    .prepare("SELECT slug FROM profiles WHERE slug = ? OR slug LIKE ?")
    .bind(safeBase, `${safeBase}-%`)
    .all<{ slug: string }>();

  const taken = new Set((existing.results || []).map((r) => r.slug));
  if (!taken.has(safeBase)) return safeBase;
  let counter = 1;
  while (taken.has(`${safeBase}-${counter}`)) counter++;
  return `${safeBase}-${counter}`;
}

export function normalizeDigits(value: unknown, maxLen = 15): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).replace(/\D/g, "").slice(0, maxLen);
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function logStructured(level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>): void {
  const entry = JSON.stringify({
    level,
    message,
    service: "digital-card-client",
    timestamp: new Date().toISOString(),
    ...(data || {}),
  });
  if (level === "error") console.error(entry);
  else if (level === "warn") console.warn(entry);
  else console.log(entry);
}
