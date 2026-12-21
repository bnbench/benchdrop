import { memo } from "react";

/**
 * BNBench's crossing: gold strands gather at the bench and leave it as blue ones, the same drawing as on
 * BNBench's bridge. Here it is the line between what is left and what is picked up. Only the pulses move.
 */
export const Lines = memo(function Lines({
  reverse = false,
  moving = false,
}: {
  reverse?: boolean;
  moving?: boolean;
}) {
  const paths = Array.from({ length: 32 }, (_, i) => {
    const f = i / 31;
    const y = 10 + f * 67;
    const up = 110 + f * 205;
    const spread = 74 + f * 82;
    return `M-10 ${spread} C95 ${-30 + f * 215} ${up} ${y - 58} 400 90 S650 ${178 - y} 810 ${180 - spread}`;
  });
  return (
    <svg
      className="lines"
      data-reverse={reverse}
      data-moving={moving}
      aria-hidden="true"
      viewBox="0 0 800 180"
      preserveAspectRatio="none"
      fill="none"
    >
      {paths.map((d, i) => (
        <path
          key={i}
          d={d}
          pathLength="100"
          strokeDasharray="50 50"
          strokeWidth={i % 9 === 0 ? 1.5 : 0.74}
          opacity={0.23 + (i % 7) / 15}
        />
      ))}
      {paths.map((d, i) => (
        <path
          key={i}
          d={d}
          pathLength="100"
          strokeDasharray="50 50"
          strokeDashoffset="50"
          className="lines__blue"
          strokeWidth={i % 9 === 0 ? 1.5 : 0.74}
          opacity={0.24 + (i % 7) / 14}
        />
      ))}
      {moving &&
        [4, 8, 13, 22, 24, 31].map((i, n) => (
          <path
            key={i}
            d={paths[i]}
            pathLength="100"
            className="lines__pulse"
            strokeDasharray="2.4 97.6"
            style={{ animationDelay: `${-n * 0.48}s` }}
          />
        ))}
    </svg>
  );
});
