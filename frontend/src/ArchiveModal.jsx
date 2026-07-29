import { useEffect, useState } from "react";
import { fetchArchive, fetchPuzzleByDate } from "./api";
import { getLocalResults } from "./localResults";

const MONTHS = ["January","February","March","April","May","June",
                 "July","August","September","October","November","December"];
const DAYS = ["Su","Mo","Tu","We","Th","Fr","Sa"];

export default function ArchiveModal({ isOpen, onClose, onSelectDate, currentDate, fetchFn, storagePrefix = "casted-v2", todayIncomplete = false }) {
  const [archive, setArchive] = useState([]);
  const [loading, setLoading] = useState(false);
  const [viewYear, setViewYear] = useState(new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(new Date().getMonth());
  const localResults = getLocalResults(storagePrefix);
  const [selecting, setSelecting] = useState(false);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  useEffect(() => {
    if (!isOpen) return;

    document.documentElement.classList.add("modal-open");
    document.body.classList.add("modal-open");

    return () => {
      document.documentElement.classList.remove("modal-open");
      document.body.classList.remove("modal-open");
    };
  }, [isOpen]);

useEffect(() => {
  if (!isOpen) return;
  setLoading(true);
  (fetchFn || fetchArchive)()
    .then(data => {
      setArchive(data);
      setViewYear(today.getFullYear());
      setViewMonth(today.getMonth());
    })
    .catch(console.error)
    .finally(() => setLoading(false));
}, [isOpen, fetchFn]);

  if (!isOpen) return null;

  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget) onClose();
  };

// Helper to safely grab the date regardless of what the API spits out
  const getPuzzleDate = (p) => p?.puzzle_date || p?.puzzleDate || p?.date;

  const puzzleDates = new Set(
    archive
      .map(p => {
        const d = getPuzzleDate(p);
        return d ? String(d).slice(0, 10) : null;
      })
      .filter(Boolean)
  );

  const archiveByDate = {};
  for (const p of archive) {
    const d = getPuzzleDate(p);
    if (d) archiveByDate[String(d).slice(0, 10)] = p;
  }

  // Calculate calendar days
  const firstDay = new Date(viewYear, viewMonth, 1).getDay(); // 0 = Sunday
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const cells = [];
  // Add empty cells for days before the 1st
  for (let i = 0; i < firstDay; i++) cells.push(null);
  // Add all days of the month
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  function prevMonth() {
      if (isFirstMonth) return;
      if (viewMonth === 0) { 
        setViewYear(y => y - 1); 
        setViewMonth(11); 
      } else {
        setViewMonth(m => m - 1);
      }
    }

  function nextMonth() {
    const now = new Date();
    if (viewYear === now.getFullYear() && viewMonth === now.getMonth()) return;
    if (viewMonth === 11) { 
      setViewYear(y => y + 1); 
      setViewMonth(0); 
    } else {
      setViewMonth(m => m + 1);
    }
  }

  const isCurrentMonth = viewYear === today.getFullYear() && viewMonth === today.getMonth();

  const firstPuzzleDate = archive.length > 0
    ? new Date((getPuzzleDate(archive[archive.length - 1]) || "").slice(0, 10) + "T00:00:00")
    : new Date(2025, 10, 30);
  const isFirstMonth = viewYear === firstPuzzleDate.getFullYear() && viewMonth === firstPuzzleDate.getMonth();

  return (
    <div className="htp-backdrop" onClick={handleBackdropClick}>
      <div className="htp-modal archive-modal-shell" onClick={(e) => e.stopPropagation()} style={{ position: "relative" }}>
        <header className="htp-header">
          <h2 className="htp-title">Puzzle Archive</h2>
          <button
            className="htp-close-btn"
            onClick={onClose}
            aria-label="Close archive"
          >
            ×
          </button>
        </header>

        {todayIncomplete && (
          <button type="button" className="archive-today-nudge" onClick={onClose}>
            You haven't played today's puzzle yet →
          </button>
        )}

        <div className="htp-body" style={{ padding: "0 12px" }}>
          {/* Month Navigation */}
          <div className="archive-header">
            <button
              className="archive-nav-btn"
              onClick={prevMonth}
              disabled={isFirstMonth}
              aria-label="Previous month"
            >
              ‹
            </button>
            <span className="archive-month-label">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              className="archive-nav-btn"
              onClick={nextMonth}
              disabled={isCurrentMonth}
              aria-label="Next month"
            >
              ›
            </button>
          </div>

          {/* Day Labels */}
          <div className="archive-day-labels">
            {DAYS.map(d => <span key={d}>{d}</span>)}
          </div>

          {/* Calendar Grid */}
          {loading ? (
            <p style={{ textAlign: "center", padding: "24px", opacity: 0.5 }}>Loading…</p>
          ) : (
            <div className="archive-grid">
              {cells.map((day, i) => {
                if (!day) return <div key={`empty-${i}`} />;

                const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                const cellDate = new Date(viewYear, viewMonth, day);
                const isFuture = cellDate >= today;
                const isToday = dateStr === today.toISOString().slice(0, 10);
                const hasPuzzle = puzzleDates.has(dateStr);
                const puzzleInfo = archiveByDate[dateStr];
                const result = localResults[dateStr];
                const isSelected = currentDate === dateStr;

                const isClickable = !isFuture && hasPuzzle;

                const cellClass = [
                  "archive-day",
                  isClickable ? "is-clickable" : "",
                  isToday ? "archive-day-today" : "",
                  isSelected ? "archive-day-selected" : "",
                  result?.status === "won" ? "archive-day-won" : "",
                  result?.status === "lost" ? "archive-day-lost" : "",
                ].filter(Boolean).join(" ");

                return (
                  <div
                    key={dateStr}
                    role={isClickable ? "button" : undefined}
                    tabIndex={isClickable ? 0 : undefined}
                    className={cellClass}
                    style={{ pointerEvents: isClickable ? "auto" : "none" }}
                    onClick={async () => {
                      if (!isClickable || selecting) return;
                      setSelecting(true);
                      try {
                        await onSelectDate(dateStr, puzzleInfo);
                        // parent closes on success; on lock it shows the premium popup
                      } finally {
                        setSelecting(false);
                      }
                    }}
                  >
                    <span className="archive-day-num">{day}</span>
                    {result && (
                      <div className={`archive-day-badge ${result.status === "won" ? "won" : "lost"}`}>
                        {result.status === "won" ? result.guessesUsed : "✕"}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {selecting && (
          <div className="archive-spinner-overlay">
            <div className="archive-spinner" />
          </div>
        )}
      </div>
    </div>
  );
}