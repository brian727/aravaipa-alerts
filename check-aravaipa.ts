import fs from "node:fs";
import path from "node:path";

// --- Configuration ---
const PERMIT_ID = "251864"; // Aravaipa Canyon Wilderness
const MONTHS_AHEAD = 4; // Covers the full 91-day rolling window (set to 12 for a full year)
const MIN_SPOTS = Number(process.argv[2]) || 1; // Pass party size via CLI (e.g., `node check-aravaipa.ts 4`) or default to 1

// Paste your confirmed West Trailhead division ID here
const WEST_DIVISION_ID = "773";

const NTFY_TOPIC = process.env.NTFY_TOPIC?.trim();
if (!NTFY_TOPIC) {
  throw new Error("Missing required environment variable: NTFY_TOPIC");
}

const STATE_FILE = path.resolve("./aravaipa-state.json");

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

type SavedState = Record<string, number>; // { "2027-03-14": 4 }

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

function loadState(): SavedState {
  if (!fs.existsSync(STATE_FILE)) return {};
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf-8").trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as SavedState;
  } catch {
    return {};
  }
}

function saveState(state: SavedState): void {
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

function formatOpeningDate(dateKey: string): string {
  const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  if (day === 6) return `${dateKey} (Sat 🌟)`;
  if (day === 0) return `${dateKey} (Sun 🌟)`;
  return dateKey;
}

async function sendAlert(
  openings: Array<{ date: string; remaining: number }>,
): Promise<void> {
  const lines = openings.map(
    (o) => `• ${formatOpeningDate(o.date)}: ${o.remaining} spot(s)`,
  );
  const body = `Aravaipa West permit openings detected:\n${lines.join(
    "\n",
  )}\n\nBook: https://www.recreation.gov/permits/${PERMIT_ID}`;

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

// --- Core Poll ---
async function checkAvailability(): Promise<void> {
  if (!WEST_DIVISION_ID) {
    console.error("Set WEST_DIVISION_ID before running.");
    return;
  }

  const prevState = loadState();
  const nextState: SavedState = {};
  const newOpenings: Array<{ date: string; remaining: number }> = [];
  const todayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Phoenix",
  }).format(new Date()); // YYYY-MM-DD in Arizona local time

  for (const month of getTargetMonths(MONTHS_AHEAD)) {
    const startDate = encodeURIComponent(`${month}T00:00:00.000Z`);
    const url = `https://www.recreation.gov/api/permits/${PERMIT_ID}/availability/month?start_date=${startDate}`;

    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      console.error(
        `[${new Date().toISOString()}] HTTP ${res.status} for ${month}`,
      );
      continue;
    }

    const data = (await res.json()) as PermitApiResponse;
    const westData = data.payload?.availability?.[WEST_DIVISION_ID];
    if (!westData) continue;

    for (const [isoDate, info] of Object.entries(westData.date_availability)) {
      const dateKey = isoDate.slice(0, 10); // YYYY-MM-DD
      if (dateKey < todayKey) continue;

      const remaining = info.remaining ?? 0;
      nextState[dateKey] = remaining;

      const prevRemaining = prevState[dateKey] ?? 0;
      if (remaining >= MIN_SPOTS && prevRemaining < MIN_SPOTS) {
        newOpenings.push({ date: dateKey, remaining });
      }
    }

    await sleep(1500); // Be polite between monthly requests
  }

  saveState(nextState);

  if (newOpenings.length > 0) {
    console.log(`[${new Date().toISOString()}] New openings:`, newOpenings);
    await sendAlert(newOpenings);
  } else {
    console.log(
      `[${new Date().toISOString()}] No new openings across next ${MONTHS_AHEAD} months.`,
    );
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
