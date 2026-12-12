// The clock's and the speed control's words.

/** A time of day, `hh:mm:ss`, from ms after midnight. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1_000) % 86_400;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(seconds / 3_600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

/** A speed as the control shows it. */
export function speedLabel(speed: number): string {
  if (speed === 0) return 'Pause';
  if (speed === 0.25) return '¼×';
  return `${String(speed)}×`;
}
