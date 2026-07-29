export const HARD_MODE_ENABLED = true;

export const BOT_REPLAY_TV_ENABLED = true;

export const BADGE_ICON_PROPS = {
  width: 20, height: 20, viewBox: "0 0 16 16", fill: "none",
  stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round",
};

export const MILESTONE_BADGES = [
  {
    id: "first-win", label: "First Win", desc: "Win your first puzzle", check: (s) => s.wins >= 1,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <line x1="3" y1="14" x2="3" y2="2" />
        <polyline points="3,3 12,5 3,7" />
      </svg>
    ),
  },
  {
    id: "perfect-1", label: "Perfect Game", desc: "Solve in 1 guess", check: (s) => (s.guessDistribution[0] || 0) >= 1,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <circle cx="8" cy="8" r="6" />
        <circle cx="8" cy="8" r="3.2" />
        <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    id: "perfect-10", label: "Sharpshooter", desc: "10 perfect games", check: (s) => (s.guessDistribution[0] || 0) >= 10,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <circle cx="9.5" cy="6.5" r="4.5" />
        <circle cx="9.5" cy="6.5" r="2" />
        <line x1="1.5" y1="14.5" x2="7.5" y2="8.5" />
        <polyline points="1.5,11 1.5,14.5 5,14.5" />
      </svg>
    ),
  },
  {
    id: "streak-3", label: "On Fire", desc: "3-game win streak", check: (s) => s.currentStreak >= 3,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <polyline points="8,1.5 10,6 12,8 10,9 11,11.5 8,14.5 5,11.5 6,9 4,8 6,6 8,1.5" />
      </svg>
    ),
  },
  {
    id: "streak-7", label: "Week Streak", desc: "7-game win streak", check: (s) => s.bestStreak >= 7,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <polyline points="5.5,2 7,5.5 8.5,7 7,8 7.7,10 5.5,13 3.3,10 4,8 2.5,7 4,5.5 5.5,2" />
        <polyline points="11,3.5 12.2,6.5 13.4,7.8 12.2,8.6 12.8,10.3 11,12.8 9.2,10.3 9.8,8.6 8.6,7.8 9.8,6.5 11,3.5" />
      </svg>
    ),
  },
  {
    id: "streak-30", label: "Streak Legend", desc: "30-game win streak", check: (s) => s.bestStreak >= 30,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <polyline points="8,1 9.8,5.8 15,6 11,9.3 12.3,14.5 8,11.6 3.7,14.5 5,9.3 1,6 6.2,5.8 8,1" />
      </svg>
    ),
  },
  {
    id: "games-25", label: "Regular", desc: "Play 25 games", check: (s) => s.totalGames >= 25,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <rect x="2" y="4" width="12" height="8" rx="1.5" />
        <line x1="6" y1="4" x2="6" y2="12" strokeDasharray="1.4,1.6" />
      </svg>
    ),
  },
  {
    id: "games-100", label: "Centurion", desc: "Play 100 games", check: (s) => s.totalGames >= 100,
    icon: (
      <svg {...BADGE_ICON_PROPS}>
        <polyline points="8,1.5 13,3.5 13,8 8,14.5 3,8 3,3.5 8,1.5" />
        <polyline points="5,7 8,9.5 11,7" />
      </svg>
    ),
  },
];
