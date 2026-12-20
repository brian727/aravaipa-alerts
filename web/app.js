// Public configuration (safe to commit to GitHub Pages)
const VAPID_PUBLIC_KEY =
  "BJ2-FiHLbFa5NxuXzBcgfRk7SGRueZ7vpEUteQVhLCtQ5QoUnw5sbSYSEWwF33LgFnAGqC1RCnLBi5tg46jyZUY";
const SUPABASE_URL = "https://hdmgoqckvubmvgyolboe.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_BM2da0qpMXYna1Vj-21bzw_kwuqZBHH";

const STORAGE_KEY = "permit-alert-settings";

const form = document.getElementById("alertForm");
const permitIdInput = document.getElementById("permitId");
const divisionIdInput = document.getElementById("divisionId");
const minSpotsInput = document.getElementById("minSpots");
const weekendsOnlyInput = document.getElementById("weekendsOnly");
const statusBox = document.getElementById("statusBox");
const testBtn = document.getElementById("testBtn");
const iosBanner = document.getElementById("iosBanner");

let swRegistration = null;

function setStatus(message) {
  statusBox.innerHTML = `<strong>Status:</strong> ${message}`;
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

function loadSavedSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved) {
      permitIdInput.value = saved.permitId || "251864";
      divisionIdInput.value = saved.divisionId || "773";
      minSpotsInput.value = String(saved.minSpots || 1);
      weekendsOnlyInput.checked = Boolean(saved.weekendsOnly);
      return;
    }
  } catch {
    // Ignore malformed localStorage data
  }
  permitIdInput.value = "251864";
  divisionIdInput.value = "773";
  minSpotsInput.value = "1";
}

function getFormSettings() {
  return {
    permitId: permitIdInput.value.trim(),
    divisionId: divisionIdInput.value.trim(),
    minSpots: Number(minSpotsInput.value) || 1,
    weekendsOnly: weekendsOnlyInput.checked,
  };
}

async function initServiceWorker() {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  if (isIos && !isStandalone) {
    iosBanner.style.display = "block";
  }

  if (!("serviceWorker" in navigator)) {
    setStatus("Service workers are not supported in this browser.");
    return;
  }

  swRegistration = await navigator.serviceWorker.register("./sw.js");
  if ("Notification" in window && Notification.permission === "granted") {
    setStatus("Notifications are enabled on this device.");
  }
}

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    permitIdInput.value = btn.dataset.permit || "";
    divisionIdInput.value = btn.dataset.division || "";
  });
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const settings = getFormSettings();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));

  if (!("Notification" in window)) {
    setStatus(
      "Notifications API unavailable here. On iPhone, add this page to your Home Screen first.",
    );
    return;
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    setStatus("Notification permission was denied.");
    return;
  }

  if (!swRegistration) {
    swRegistration = await navigator.serviceWorker.register("./sw.js");
  }

  if (
    VAPID_PUBLIC_KEY &&
    SUPABASE_URL &&
    SUPABASE_PUBLISHABLE_KEY &&
    !SUPABASE_PUBLISHABLE_KEY.startsWith("PASTE_")
  ) {
    const subscription = await swRegistration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });

    const headers = {
      "Content-Type": "application/json",
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Prefer: "return=minimal",
    };
    if (SUPABASE_PUBLISHABLE_KEY.startsWith("eyJ")) {
      headers.Authorization = `Bearer ${SUPABASE_PUBLISHABLE_KEY}`;
    }

    const res = await fetch(`${SUPABASE_URL}/rest/v1/subscriptions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        permit_id: settings.permitId,
        division_id: settings.divisionId,
        min_spots: settings.minSpots,
        weekends_only: settings.weekendsOnly,
        endpoint: subscription.endpoint,
        push_subscription: subscription.toJSON(),
      }),
    });

    if (res.status === 409) {
      setStatus("This device is already subscribed to live push alerts!");
      return;
    }

    if (!res.ok) {
      setStatus(`Failed to save to server (HTTP ${res.status}).`);
      return;
    }

    setStatus("Saved and subscribed to live push alerts!");
    return;
  }

  setStatus(
    "Settings saved and notifications enabled! (Backend/VAPID not connected yet—use Send Test Notification to verify.)",
  );
});

testBtn.addEventListener("click", async () => {
  if (!("Notification" in window)) {
    setStatus("Notifications are not available in this browser view.");
    return;
  }

  if (Notification.permission !== "granted") {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setStatus("Please allow notifications first.");
      return;
    }
  }

  if (!swRegistration) {
    swRegistration = await navigator.serviceWorker.register("./sw.js");
  }

  const settings = getFormSettings();
  await swRegistration.showNotification("Aravaipa Canyon Permit Open!", {
    body: `Test alert for Permit ${settings.permitId} (Division ${settings.divisionId}, min ${settings.minSpots} spot(s))`,
    icon: "./icon.svg",
    data: { url: `https://www.recreation.gov/permits/${settings.permitId}` },
  });

  setStatus("Test notification sent!");
});

loadSavedSettings();
initServiceWorker();
