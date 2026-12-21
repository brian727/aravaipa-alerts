import fs from "node:fs";
import path from "node:path";
import * as webpush from "web-push";
import type { PushSubscription } from "web-push";

// --- Configuration ---
const PERMIT_ID = "251864"; // Aravaipa Canyon Wilderness
const MONTHS_AHEAD = 4; // Covers the full 91-day rolling window (set to 12 for a full year)
const MIN_SPOTS = Number(process.argv[2]) || 1; // Pass party size via CLI (e.g., `node check-aravaipa.ts 4`) or default to 1
const WEST_DIVISION_ID = "773";

const NTFY_TOPIC = process.env.NTFY_TOPIC?.trim();
const SUPABASE_URL = process.env.SUPABASE_URL?.trim();
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY?.trim();
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY?.trim();
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY?.trim();
const VAPID_SUBJECT =
  process.env.VAPID_SUBJECT?.trim() || "mailto:alerts@example.com";

const STATE_FILE = path.resolve("./aravaipa-state.json");
const MULTI_STATE_FILE = path.resolve("./permit-state.json");

// --- Types ---
interface DayAvailability {
  remaining: number;
  total: number;
  show_walkup?: boolean;
  is_secret_quota?: boolean;
}

interface PermitApiResponse {
  payload?: {
    availability?: Record<
      string,
      {
        division_id: string;
        date_availability: Record<string, DayAvailability>;
      }
    >;
  };
}

interface SubscriptionRow {
  id: string;
  permit_id: string;
  division_id: string;
  min_spots: number;
  weekends_only: boolean;
  endpoint: string;
  push_subscription: PushSubscription;
}

type SavedState = Record<string, number>; // { "2027-03-14": 4 }
type MultiSavedState = Record<string, SavedState>; // { "251864:773": { "2027-03-14": 4 } }

// --- Helpers ---
function getTargetMonths(count: number): string[] {
  const months: string[] = [];
  const now = new Date();

  for (let i = 0; i < count; i++) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1),
    );
    months.push(d.toISOString().slice(0, 10)); // "YYYY-MM-01"
  }
  return months;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function loadJsonFile<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = fs.readFileSync(filePath, "utf-8").trim();
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return fallback;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

function saveJsonFile(filePath: string, data: unknown): void {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function isWeekend(dateKey: string): boolean {
  const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function formatOpeningDate(dateKey: string): string {
  const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  if (day === 6) return `${dateKey} (Sat 🌟)`;
  if (day === 0) return `${dateKey} (Sun 🌟)`;
  return dateKey;
}

function formatOpeningsBody(
  permitId: string,
  openings: Array<{ date: string; remaining: number }>,
): string {
  const lines = openings.map(
    (o) => `• ${formatOpeningDate(o.date)}: ${o.remaining} spot(s)`,
  );
  return `Permit ${permitId} openings detected:\n${lines.join(
    "\n",
  )}\n\nBook: https://www.recreation.gov/permits/${permitId}`;
}

async function sendNtfyAlert(
  openings: Array<{ date: string; remaining: number }>,
): Promise<void> {
  if (!NTFY_TOPIC) return;
  const body = formatOpeningsBody(PERMIT_ID, openings);

  const res = await fetch(`https://ntfy.sh/${NTFY_TOPIC}`, {
    method: "POST",
    headers: {
      Title: "Aravaipa Canyon Permit Open!",
      Priority: "high",
      Tags: "hiking_boot,tada",
    },
    body,
  });

  if (!res.ok) {
    console.error(
      `[ntfy] Failed to send alert: ${res.status} ${res.statusText}`,
    );
  }
}

function supabaseHeaders(key: string): Record<string, string> {
  const headers: Record<string, string> = { apikey: key };
  if (key.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

async function fetchSubscribers(): Promise<SubscriptionRow[]> {
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) return [];

  const res = await fetch(`${SUPABASE_URL}/rest/v1/subscriptions?select=*`, {
    headers: supabaseHeaders(SUPABASE_SECRET_KEY),
  });

  if (!res.ok) {
    console.error(
      `[supabase] Failed to fetch subscriptions: ${res.status} ${res.statusText}`,
    );
    return [];
  }

  return (await res.json()) as SubscriptionRow[];
}

async function deleteSubscription(id: string): Promise<void> {
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) return;

  await fetch(`${SUPABASE_URL}/rest/v1/subscriptions?id=eq.${id}`, {
    method: "DELETE",
    headers: supabaseHeaders(SUPABASE_SECRET_KEY),
  });
}

async function fetchPermitAvailability(
  permitId: string,
  divisionId: string,
  todayKey: string,
): Promise<SavedState> {
  const availability: SavedState = {};

  for (const month of getTargetMonths(MONTHS_AHEAD)) {
    const startDate = encodeURIComponent(`${month}T00:00:00.000Z`);
    const url = `https://www.recreation.gov/api/permits/${permitId}/availability/month?start_date=${startDate}`;

    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      console.error(
        `[${new Date().toISOString()}] HTTP ${res.status} for ${permitId} ${month}`,
      );
      continue;
    }

    const data = (await res.json()) as PermitApiResponse;
    const divisionData = data.payload?.availability?.[divisionId];
    if (!divisionData) continue;

    for (const [isoDate, info] of Object.entries(
      divisionData.date_availability,
    )) {
      const dateKey = isoDate.slice(0, 10); // YYYY-MM-DD
      if (dateKey < todayKey) continue;
      availability[dateKey] = info.remaining ?? 0;
    }

    await sleep(1500); // Be polite between monthly requests
  }

  return availability;
}

// --- Core Poll ---
async function checkAvailability(): Promise<void> {
  const webPushEnabled = Boolean(
    SUPABASE_URL &&
      SUPABASE_SECRET_KEY &&
      VAPID_PUBLIC_KEY &&
      VAPID_PRIVATE_KEY,
  );

  if (!NTFY_TOPIC && !webPushEnabled) {
    throw new Error(
      "Set NTFY_TOPIC or Supabase + VAPID environment variables.",
    );
  }

  if (webPushEnabled && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(
      VAPID_SUBJECT,
      VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY,
    );
  }

  const todayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Phoenix",
  }).format(new Date()); // YYYY-MM-DD in Arizona local time

  const subscribers = webPushEnabled ? await fetchSubscribers() : [];

  // Build unique (permitId, divisionId) targets
  const targets = new Map<string, { permitId: string; divisionId: string }>();
  if (NTFY_TOPIC) {
    targets.set(`${PERMIT_ID}:${WEST_DIVISION_ID}`, {
      permitId: PERMIT_ID,
      divisionId: WEST_DIVISION_ID,
    });
  }
  for (const sub of subscribers) {
    targets.set(`${sub.permit_id}:${sub.division_id}`, {
      permitId: sub.permit_id,
      divisionId: sub.division_id,
    });
  }

  const prevLegacyState = loadJsonFile<SavedState>(STATE_FILE, {});
  const prevMultiState = loadJsonFile<MultiSavedState>(MULTI_STATE_FILE, {});
  const nextMultiState: MultiSavedState = {};

  for (const [key, { permitId, divisionId }] of targets.entries()) {
    const nextState = await fetchPermitAvailability(
      permitId,
      divisionId,
      todayKey,
    );
    nextMultiState[key] = nextState;

    const prevState =
      prevMultiState[key] ??
      (key === `${PERMIT_ID}:${WEST_DIVISION_ID}` ? prevLegacyState : {});

    // 1. Legacy ntfy alert for Aravaipa West
    if (NTFY_TOPIC && key === `${PERMIT_ID}:${WEST_DIVISION_ID}`) {
      const ntfyOpenings: Array<{ date: string; remaining: number }> = [];
      for (const [dateKey, remaining] of Object.entries(nextState)) {
        const prevRemaining = prevState[dateKey] ?? 0;
        if (remaining >= MIN_SPOTS && prevRemaining < MIN_SPOTS) {
          ntfyOpenings.push({ date: dateKey, remaining });
        }
      }

      saveJsonFile(STATE_FILE, nextState);

      if (ntfyOpenings.length > 0) {
        console.log(
          `[${new Date().toISOString()}] New ntfy openings:`,
          ntfyOpenings,
        );
        await sendNtfyAlert(ntfyOpenings);
      } else {
        console.log(
          `[${new Date().toISOString()}] No new openings for ${key}.`,
        );
      }
    }

    // 2. Web Push alerts for matching PWA subscribers
    const matchingSubs = subscribers.filter(
      (s) => `${s.permit_id}:${s.division_id}` === key,
    );

    for (const sub of matchingSubs) {
      const subOpenings: Array<{ date: string; remaining: number }> = [];
      for (const [dateKey, remaining] of Object.entries(nextState)) {
        if (sub.weekends_only && !isWeekend(dateKey)) continue;
        const prevRemaining = prevState[dateKey] ?? 0;
        if (remaining >= sub.min_spots && prevRemaining < sub.min_spots) {
          subOpenings.push({ date: dateKey, remaining });
        }
      }

      if (subOpenings.length === 0) continue;

      const payload = JSON.stringify({
        title: `Permit ${permitId} Open!`,
        body: formatOpeningsBody(permitId, subOpenings),
        url: `https://www.recreation.gov/permits/${permitId}`,
      });

      try {
        await webpush.sendNotification(sub.push_subscription, payload);
        console.log(
          `[web-push] Sent ${subOpenings.length} opening(s) to ${sub.id}`,
        );
      } catch (err: unknown) {
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          console.log(`[web-push] Removing expired subscription ${sub.id}`);
          await deleteSubscription(sub.id);
        } else {
          console.error(`[web-push] Failed for ${sub.id}:`, err);
        }
      }
    }
  }

  if (webPushEnabled) {
    saveJsonFile(MULTI_STATE_FILE, nextMultiState);
  }
}

// --- Entrypoint ---
async function main(): Promise<void> {
  await checkAvailability();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
