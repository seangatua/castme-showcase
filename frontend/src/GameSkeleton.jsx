export default function GameSkeleton() {
  return (
    <div className="game game-skeleton">
      <div className="poster-row poster-row-top">
        <div className="poster-skeleton skeleton-shimmer" />
      </div>
      <div className="grid-container skeleton-grid">
        {Array.from({ length: 6 }).map((_, i) => (
          <div className="grid-item" key={i}>
            <div className="skeleton-tile skeleton-shimmer" />
            <div className="skeleton-pill skeleton-shimmer" />
          </div>
        ))}
      </div>
      <div className="guess-form-skeleton">
        <div className="guess-input-skeleton skeleton-shimmer" />
        <div className="guess-button-skeleton skeleton-shimmer" />
      </div>
    </div>
  );
}
