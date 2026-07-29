import { describe, test, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EmailCaptureForm from "../EmailCaptureForm";
import { subscribeEmail } from "../api";

vi.mock("../api", () => ({
  subscribeEmail: vi.fn(),
}));

describe("EmailCaptureForm", () => {
  beforeEach(() => {
    subscribeEmail.mockReset();
  });

  test("shows a validation error for an invalid email without calling the API", async () => {
    const user = userEvent.setup();
    render(<EmailCaptureForm onSuccess={() => {}} onDismiss={() => {}} />);

    await user.type(screen.getByPlaceholderText("your@email.com"), "not-an-email");
    await user.click(screen.getByText("📧 Remind me daily"));

    expect(await screen.findByText("Enter a valid email.")).toBeInTheDocument();
    expect(subscribeEmail).not.toHaveBeenCalled();
  });

  test("calls onSuccess and shows the confirmation state after a successful subscribe", async () => {
    subscribeEmail.mockResolvedValue(true);
    const onSuccess = vi.fn();
    const user = userEvent.setup();
    render(<EmailCaptureForm onSuccess={onSuccess} onDismiss={() => {}} />);

    await user.type(screen.getByPlaceholderText("your@email.com"), "player@example.com");
    await user.click(screen.getByText("📧 Remind me daily"));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(await screen.findByText("You're in!")).toBeInTheDocument();
  });

  test("shows an error message if the API call fails", async () => {
    subscribeEmail.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<EmailCaptureForm onSuccess={() => {}} onDismiss={() => {}} />);

    await user.type(screen.getByPlaceholderText("your@email.com"), "player@example.com");
    await user.click(screen.getByText("📧 Remind me daily"));

    expect(await screen.findByText("Something went wrong. Try again.")).toBeInTheDocument();
  });

  test("calls onDismiss when 'No thanks' is clicked", async () => {
    const onDismiss = vi.fn();
    const user = userEvent.setup();
    render(<EmailCaptureForm onSuccess={() => {}} onDismiss={onDismiss} />);

    await user.click(screen.getByText("No thanks"));
    expect(onDismiss).toHaveBeenCalled();
  });
});
