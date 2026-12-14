/** A colour stop: a percentage and the `#rrggbb` colour reached exactly there. */
export type Stop = readonly [percent: number, color: string]

export type Oklch = { l: number; c: number; h: number }

const toLinear = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4

const fromLinear = (channel: number): number =>
  channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055

/** `#rrggbb` to OKLCH: lightness 0 to 1, chroma, and hue in degrees from 0 to 360. */
export function toOklch(hex: string): Oklch {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(index => toLinear(parseInt(hex.slice(index, index + 2), 16) / 255))

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)

  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s

  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(a, bb),
    h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360,
  }
}

/** OKLCH to `#rrggbb`; a colour outside sRGB is cut channel by channel to its edge. */
export function fromOklch({ l, c, h }: Oklch): string {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)

  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3

  const channels = [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ]

  return `#${channels
    .map(channel => Math.round(Math.min(Math.max(fromLinear(Math.max(channel, 0)), 0), 1) * 255))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')}`
}

/** The colour `t` of the way from one colour to the next: lightness and chroma straight, the hue by the shorter arc. */
function mix(from: string, to: string, t: number): string {
  const start = toOklch(from)
  const end = toOklch(to)
  const arc = ((end.h - start.h + 540) % 360) - 180

  return fromOklch({
    l: start.l + (end.l - start.l) * t,
    c: start.c + (end.c - start.c) * t,
    h: (start.h + arc * t + 360) % 360,
  })
}

/**
 * The colour at `percent` along `stops` (ascending), blended in OKLCH so a midpoint keeps the
 * lightness and saturation of its neighbours instead of going muddy as it does in RGB.
 * A stop's own colour is returned as written; outside the first and last stop it holds.
 */
export function blend(stops: readonly Stop[], percent: number): string {
  const first = stops[0]
  const last = stops[stops.length - 1]

  if (first === undefined || last === undefined) {
    throw new Error('A gradient needs at least one stop')
  }

  if (Number.isNaN(percent) || percent <= first[0]) {
    return first[1]
  }

  if (percent >= last[0]) {
    return last[1]
  }

  const index = stops.findIndex(([at]) => at > percent)
  const [fromAt, fromColor] = stops[index - 1] ?? first
  const [toAt, toColor] = stops[index] ?? last

  return percent === fromAt ? fromColor : mix(fromColor, toColor, (percent - fromAt) / (toAt - fromAt))
}
