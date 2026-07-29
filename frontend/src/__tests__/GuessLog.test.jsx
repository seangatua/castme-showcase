import { describe, test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import GuessLog from "../GuessLog";

const actors = [{ name: "Tom Hanks" }, { name: "Meg Ryan" }];

describe("GuessLog", () => {
  test("renders nothing when there are no guesses yet", () => {
    const { container } = render(
      <GuessLog attemptDetails={[]} actors={actors} isTv={false} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  test("ignores non-guess attempt entries (e.g. skips) when deciding whether to render", () => {
    const { container } = render(
      <GuessLog attemptDetails={[{ type: "skip" }]} actors={actors} isTv={false} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  test("renders a wrong guess with its title and year-direction arrow", () => {
    const attemptDetails = [
      { type: "guess", guess: "Sleepless in Seattle", correct: false, guessYear: 1993, yearDir: "older" },
    ];
    render(<GuessLog attemptDetails={attemptDetails} actors={actors} isTv={false} />);
    expect(screen.getByText("Sleepless in Seattle")).toBeInTheDocument();
    expect(screen.getByText("1993 ↓")).toBeInTheDocument();
  });

  test("omits the deduction summary once the player has won", () => {
    const attemptDetails = [
      { type: "guess", guess: "You've Got Mail", correct: true },
    ];
    render(<GuessLog attemptDetails={attemptDetails} actors={actors} isTv={false} />);
    expect(screen.queryByText("what you know")).not.toBeInTheDocument();
  });

  test("shows the deduction summary while still guessing, with the year range folded across guesses", () => {
    const attemptDetails = [
      { type: "guess", guess: "Guess A", correct: false, guessYear: 2000, yearDir: "newer" },
      { type: "guess", guess: "Guess B", correct: false, guessYear: 2010, yearDir: "older" },
    ];
    render(<GuessLog attemptDetails={attemptDetails} actors={actors} isTv={false} />);
    expect(screen.getByText("what you know")).toBeInTheDocument();
    expect(screen.getByText("2000—2010")).toBeInTheDocument();
  });

  test("labels the director/creator row appropriately for TV vs movies", () => {
    const attemptDetails = [
      { type: "guess", guess: "Guess A", correct: false, guessCreator: "Shonda Rhimes" },
    ];
    const { rerender } = render(<GuessLog attemptDetails={attemptDetails} actors={actors} isTv={false} />);
    expect(screen.getByText(/Dir\./)).toBeInTheDocument();

    rerender(<GuessLog attemptDetails={attemptDetails} actors={actors} isTv={true} />);
    expect(screen.getByText(/Cr\./)).toBeInTheDocument();
  });
});
