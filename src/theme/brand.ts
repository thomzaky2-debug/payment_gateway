/**
 * The merchant portal's brand green, in one place.
 *
 * `green` is the fill colour (buttons, pills, toggles). It was #10b981, which put
 * white labels at 2.54:1 — below every accessibility floor. #059669 keeps the same
 * emerald hue a step darker and lifts white-on-green to 3.77:1 while staying at
 * 4.74:1 against the dark card, so green text on a dark surface still reads.
 *
 * `accent` is the lighter green used for text and icons on dark surfaces: it keeps
 * the 7.04:1 it always had, so darkening the buttons does not dim the copy.
 */
export const BRAND = {
  /** Button and fill green. */
  green: '#059669',
  /** Pressed / hover state, one step darker again. */
  greenHover: '#047857',
  /** Text and icon green on dark surfaces. */
  accent: '#10b981',
  /** Light accent used for emphasis on dark surfaces. */
  soft: '#34d399',
} as const

export type BrandColor = typeof BRAND
