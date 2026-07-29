self.addEventListener("push", (event) => {
  // Extract JSON payload from the push event
  let data;
  try {
    data = event.data?.json() || {};
  } catch (err) {
    console.error("Failed to parse push notification data:", err);
    data = {};
  }

  // Ensure we have required fields with sensible defaults
  const title = data.title || "CastMe";
  const body = data.body || "Today's puzzle is ready.";
  const icon = data.icon || "/icon-192.png";
  const badge = data.badge || "/icon-192.png";
  const url = data.url || "https://castme.wtf";
  const tag = data.tag || "casted-notification"; // Prevent duplicate notifications

  console.log("🔔 Push notification received:", { title, body });

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      badge,
      tag, // ← Groups notifications with the same tag
      data: { url },
      requireInteraction: false, // Set to true if you want users to dismiss manually
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  console.log("👆 Notification clicked:", event.notification.data.url);
  event.notification.close();

  event.waitUntil(
    clients.matchAll({ type: "window" }).then((clientList) => {
      // Check if the app is already open in a window
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if (client.url === event.notification.data.url && "focus" in client) {
          return client.focus();
        }
      }
      // If not open, open a new window
      if (clients.openWindow) {
        return clients.openWindow(event.notification.data.url);
      }
    })
  );
});

self.addEventListener("notificationclose", (event) => {
  console.log("❌ Notification dismissed by user");
  // Optional: track when users dismiss notifications
});