import { useState } from "react";

export default function ActorImage({ src, alt }) {
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  const hasValidSrc = Boolean(src) && !errored;

  // compute initials fallback (optional)
  const initials =
    (alt || "")
      .split(" ")
      .map((p) => p[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "";

  if (!hasValidSrc) {
    // Show the skeleton + initials fallback when there is no image
    return (
      <div className="actor-image-wrapper">
        <div className="actor-skeleton" />
        <div className="actor-fallback">
          <span className="actor-fallback-initials">{initials || "—"}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="actor-image-wrapper">
      {!loaded && <div className="actor-skeleton" />}
      <img
        src={src}
        alt={alt || "actor"}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => setErrored(true)}
        className={`actor-image ${loaded ? "loaded" : ""}`}
      />
    </div>
  );
}
