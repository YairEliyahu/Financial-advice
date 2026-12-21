export function LiquidFilter() {
  return (
    <svg className="liquid-filter" width="0" height="0" aria-hidden="true" focusable="false">
      <filter id="ixd-liquid" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.006 0.01" numOctaves={2} seed={11} result="noise" />
        <feGaussianBlur in="noise" stdDeviation={2.5} result="soft" />
        <feDisplacementMap in="SourceGraphic" in2="soft" scale={28} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}
