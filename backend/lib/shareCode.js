// lib/shareCode.js
//
// Decode state string "123-1023..." into usable data.
//
// Movies/TV legacy format: {mv|tv}-GameNum-Row1Row2Row3... (0=Empty, 1=Wrong,
//   2=Correct, 3=Skip). Still decoded/rendered unchanged for already-shared
//   links -- only new shares use the progression format below.
//
// Movies/TV progression format ("p1"): {mv|tv}-GameNum-p1-Outcome-MaxAttempts-
//   TotalAttemptsUsed-RowsPacked. The literal "p1" marker in the 3rd segment
//   is what disambiguates from the legacy format (whose 3rd segment is
//   always a plain 0-3 digit string and can never contain a letter).
//   RowsPacked is 4 base36 chars per wrong/skip attempt, chronological:
//   {newAutoCount 0|1}{newOrangeCount}{upgradeCount}{tier 0=none|1=amber|2=gold}.
//   See frontend/src/GameBoard.jsx's buildProgressionModel() for the encode
//   side -- there's exactly ONE slot per real distinct actor (never two
//   cells for the same actor even if they're both auto-revealed AND
//   guess-matched); a slot starts "auto" and can only ever be upgraded to
//   amber/gold, never duplicated or downgraded. Each attempt may add
//   newOrangeCount brand-new amber/gold slots (actors not yet known),
//   upgrade upgradeCount existing auto slots to amber/gold (same actor,
//   now also guess-matched), and/or add newAutoCount new plain slots (the
//   sequential reveal, only if that actor isn't already slotted this
//   turn). A won game gets one final "completion" row = the last row's
//   cell count, all green -- green is reserved for that celebratory row
//   alone, never used during the progression itself.
//
// Connections format: cx-GameNum-Outcome-Mistakes-SolvedCount-TierDigits
//   Outcome: 1=won, 0=lost. TierDigits are 4-per-row (one row per guess),
//   1=yellow, 2=green, 3=blue, 4=purple -- same order buildShareGrid() uses.

// parseInt(undefined, 36) does NOT return NaN -- it stringifies its
// argument first, and the string "undefined" happens to be composed
// entirely of valid base-36 digits, so it silently parses to a real
// (huge) number. Guard explicitly rather than relying on `|| fallback`.
function fromB36(str, fallback) {
  if (typeof str !== "string" || str.length === 0) return fallback;
  const n = parseInt(str, 36);
  return Number.isFinite(n) ? n : fallback;
}

function expandProgressionRows(rowsPacked, won) {
  const cells = [{ type: "auto" }]; // row 0 seed -- auto-revealed, not green
  const rows = [[...cells]];
  const numAttemptRows = Math.floor((rowsPacked || "").length / 4);

  for (let i = 0; i < numAttemptRows; i++) {
    const chunk = rowsPacked.slice(i * 4, i * 4 + 4);
    const newAutoCount = parseInt(chunk[0], 36) || 0;
    const newOrangeCount = parseInt(chunk[1], 36) || 0;
    const upgradeCount = parseInt(chunk[2], 36) || 0;
    const tier = parseInt(chunk[3], 36) || 0;
    const tierType = tier >= 2 ? "gold" : "amber";

    // Upgrade existing auto cells first (which specific one doesn't carry
    // any real meaning to a viewer -- it's an abstract grid, not a seating
    // chart -- so oldest-still-auto-first is a fine, deterministic choice).
    let upgraded = 0;
    for (let j = 0; j < cells.length && upgraded < upgradeCount; j++) {
      if (cells[j].type === "auto") {
        cells[j] = { type: tierType }; // replace, never mutate -- earlier row snapshots keep the old object
        upgraded++;
      }
    }
    for (let j = 0; j < newOrangeCount; j++) cells.push({ type: tierType });
    for (let j = 0; j < newAutoCount; j++) cells.push({ type: "auto" });

    rows.push([...cells]);
  }

  // Completion row: same cell count as the last progression row, recolored
  // entirely green -- abstracts away *how* each actor became known (auto-
  // reveal vs. warmth) and just shows how many it took to crack it.
  if (won) rows.push(cells.map(() => ({ type: "green" })));

  return rows;
}

function decodeShareCode(code) {
  try {
    const parts = code.split("-");
    if (parts[0] === "tv" || parts[0] === "mv") {
      const [gameType, gameNum, marker] = parts;
      if (marker === "p1") {
        const [, , , outcome, maxAttempts, totalAttemptsUsed, rowsPacked] = parts;
        const won = outcome === "1";
        return {
          gameType,
          gameNum,
          format: "progression",
          won,
          maxAttempts: fromB36(maxAttempts, 6),
          totalAttemptsUsed: fromB36(totalAttemptsUsed, 0),
          rows: expandProgressionRows(rowsPacked, won),
        };
      }
      const marks = marker;
      return { gameType, gameNum, format: "legacy", marks: (marks || "").split("").map(Number) };
    }
    if (parts[0] === "cx") {
      const [gameType, gameNum, outcome, mistakes, solvedCount, digits] = parts;
      const flat = (digits || "").split("").map(Number);
      const rows = [];
      for (let i = 0; i < flat.length; i += 4) rows.push(flat.slice(i, i + 4));
      return {
        gameType,
        gameNum,
        format: "cx",
        won: outcome === "1",
        mistakes: parseInt(mistakes, 10) || 0,
        solvedCount: parseInt(solvedCount, 10) || 0,
        rows,
      };
    }
    // legacy codes with no prefix — default to movie
    const [gameNum, marks] = parts;
    return { gameType: "mv", gameNum, format: "legacy", marks: (marks || "").split("").map(Number) };
  } catch {
    return null;
  }
}

module.exports = { decodeShareCode };
