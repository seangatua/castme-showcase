import { describe, test, expect } from "vitest";
import { render } from "@testing-library/react";
import GameSkeleton from "../GameSkeleton";

describe("GameSkeleton", () => {
  test("renders without crashing and shows 6 placeholder tiles", () => {
    const { container } = render(<GameSkeleton />);
    expect(container.querySelectorAll(".skeleton-tile")).toHaveLength(6);
  });
});
