import { useId } from "react";

/**
 * Marginalia's studio brand mark: an espresso-ink folio squircle with a
 * luminous vermilion-amber margin annotation bar and an architectural
 * folded-page "M" monogram.
 */
export function BrandMark({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient
          id={`${uid}-bg`}
          x1="64"
          y1="24"
          x2="448"
          y2="488"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#2D2621" />
          <stop offset="100%" stopColor="#161210" />
        </linearGradient>
        <linearGradient
          id={`${uid}-ribbon`}
          x1="112"
          y1="108"
          x2="140"
          y2="404"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#F5A65B" />
          <stop offset="50%" stopColor="#E0663B" />
          <stop offset="100%" stopColor="#B93F21" />
        </linearGradient>
        <linearGradient
          id={`${uid}-front`}
          x1="184"
          y1="112"
          x2="316"
          y2="400"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFDF8" />
          <stop offset="100%" stopColor="#F2E9D9" />
        </linearGradient>
        <linearGradient
          id={`${uid}-back`}
          x1="300"
          y1="112"
          x2="412"
          y2="400"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#EBE0CD" />
          <stop offset="100%" stopColor="#D4C3AB" />
        </linearGradient>
      </defs>

      <rect
        x="12"
        y="12"
        width="488"
        height="488"
        rx="116"
        fill={`url(#${uid}-bg)`}
      />
      <rect
        x="16"
        y="16"
        width="480"
        height="480"
        rx="112"
        stroke="#FFF5E4"
        strokeOpacity="0.18"
        strokeWidth="4"
      />
      <rect
        x="108"
        y="114"
        width="32"
        height="284"
        rx="16"
        fill={`url(#${uid}-ribbon)`}
      />
      <path
        d="M352 114H374C386.15 114 396 123.85 396 136V376C396 388.15 386.15 398 374 398H352C339.85 398 330 388.15 330 376V226L288 292L258 245L333.5 125.2C337.54 118.84 344.54 114 352 114Z"
        fill={`url(#${uid}-back)`}
      />
      <path
        d="M178 136C178 123.85 187.85 114 200 114H221.6C229.4 114 236.64 118.14 240.58 124.88L288 206L335.42 124.88C339.36 118.14 346.6 114 354.4 114H374C386.15 114 396 123.85 396 136V144L299.6 300.6C294.25 309.3 281.75 309.3 276.4 300.6L244 248V376C244 388.15 234.15 398 222 398H200C187.85 398 178 388.15 178 376V136Z"
        fill={`url(#${uid}-front)`}
      />
    </svg>
  );
}
