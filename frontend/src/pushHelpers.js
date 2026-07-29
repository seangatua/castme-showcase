export function shouldPromptReminder() {
  try {
    if (localStorage.getItem("casted-reminder-subscribed")) return false; // already in → never

    const dismissedCount = Number(localStorage.getItem("casted-reminder-dismissed-count") || 0);
    if (dismissedCount >= 3) return false; // respect the 3-strike dismissal rule

    // cooldown: don't re-ask within 7 days of the last prompt
    const last = Number(localStorage.getItem("casted-reminder-prompted-at") || 0);
    if (last && Date.now() - last < 7 * 24 * 60 * 60 * 1000) return false;

    localStorage.setItem("casted-reminder-prompted-at", String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

export function isPushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    Notification.permission !== "denied"
  );
}
