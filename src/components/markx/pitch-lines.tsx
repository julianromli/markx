/** Board px per meter. The field is 105 by 68 meters. */
const METER = 12
export const PITCH_SIZE = { width: 105 * METER, height: 68 * METER }

/** Everything at one end, drawn for the left goal. */
const END =
  "M0 13.84H16.5V54.16H0M0 24.84H5.5V43.16H0M16.5 26.69A9.15 9.15 0 0 1 16.5 41.31" +
  "M0 1A1 1 0 0 0 1 0M1 68A1 1 0 0 0 0 67"

/**
 * Paint on grass is slightly see-through. In the color, not as `opacity`,
 * which would cost an extra pass for the whole field on every frame.
 */
const PAINT = "rgb(255 255 255 / 0.8)"

/** The chalk lines of a soccer field, in meters. */
export function PitchLines({ className }: { className?: string }) {
  const end = (
    <>
      <path d={END} />
      <circle cx="11" cy="34" r=".25" fill={PAINT} stroke="none" />
      {/* The goal, with a hint of its net. */}
      <path d="M0 30.34H-2.4V37.66H0" fill="#fff" fillOpacity=".15" />
    </>
  )
  return (
    <svg
      viewBox="0 0 105 68"
      {...PITCH_SIZE}
      className={className}
      overflow="visible"
      fill="none"
      stroke={PAINT}
      strokeWidth=".3"
    >
      <path d="M0 0H105V68H0ZM52.5 0V68" />
      <circle cx="52.5" cy="34" r="9.15" />
      <circle cx="52.5" cy="34" r=".35" fill={PAINT} stroke="none" />
      <g>{end}</g>
      <g transform="matrix(-1 0 0 1 105 0)">{end}</g>
    </svg>
  )
}
