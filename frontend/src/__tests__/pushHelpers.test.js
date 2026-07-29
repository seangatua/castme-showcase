import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { shouldPromptReminder, isPushSupported } from "../pushHelpers";

describe("shouldPromptReminder", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("returns true for a brand-new visitor with no prior state", () => {
    expect(shouldPromptReminder()).toBe(true);
  });

  test("returns false if already subscribed", () => {
    localStorage.setItem("casted-reminder-subscribed", "1");
    expect(shouldPromptReminder()).toBe(false);
  });

  test("returns false after 3 dismissals (3-strike rule)", () => {
    localStorage.setItem("casted-reminder-dismissed-count", "3");
    expect(shouldPromptReminder()).toBe(false);
  });

  test("returns false within the 7-day cooldown of the last prompt", () => {
    localStorage.setItem("casted-reminder-prompted-at", String(Date.now()));
    expect(shouldPromptReminder()).toBe(false);
  });

  test("returns true again after the 7-day cooldown has elapsed", () => {
    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    localStorage.setItem("casted-reminder-prompted-at", String(eightDaysAgo));
    expect(shouldPromptReminder()).toBe(true);
  });

  test("records a new prompt timestamp when it returns true", () => {
    expect(shouldPromptReminder()).toBe(true);
    expect(localStorage.getItem("casted-reminder-prompted-at")).not.toBeNull();
  });
});

describe("isPushSupported", () => {
  const originalNotification = globalThis.Notification;
  const originalServiceWorker = navigator.serviceWorker;
  const originalPushManager = globalThis.PushManager;

  afterEach(() => {
    globalThis.Notification = originalNotification;
    globalThis.PushManager = originalPushManager;
    Object.defineProperty(navigator, "serviceWorker", { value: originalServiceWorker, configurable: true });
  });

  test("returns false when Notification/PushManager/serviceWorker are unavailable (typical jsdom default)", () => {
    delete globalThis.Notification;
    delete globalThis.PushManager;
    expect(isPushSupported()).toBe(false);
  });

  test("returns false when Notification permission is explicitly denied", () => {
    Object.defineProperty(navigator, "serviceWorker", { value: {}, configurable: true });
    globalThis.PushManager = function () {};
    globalThis.Notification = { permission: "denied" };
    expect(isPushSupported()).toBe(false);
  });

  test("returns true when every requirement is present and permission isn't denied", () => {
    Object.defineProperty(navigator, "serviceWorker", { value: {}, configurable: true });
    globalThis.PushManager = function () {};
    globalThis.Notification = { permission: "default" };
    expect(isPushSupported()).toBe(true);
  });
});
