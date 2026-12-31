const MOST_RATIO = 2;
const MOST_PIXELS = 5.2e6;
const SLOW_FRAMES = 45;
const LONG_FRAME = 0.2;
const MOST_STALLS = 3;
const LONG_COUNTS = 5;
const GRACE = 1.25;

export interface Timing {
  seconds: number;
  late: boolean;
  behind: boolean;
  swapping?: boolean;
}

export function createSharpness() {
  let over = 2;
  let slow = 0;
  let long = 0;
  let grace = GRACE;
  const rest = () => {
    slow = 0;
    long = 0;
  };
  const at = (times: number, display: number, width: number, height: number) =>
    Math.min(display * times, MOST_RATIO, Math.sqrt(MOST_PIXELS / (width * height)));

  return {
    ratio: (display: number, width: number, height: number) => at(over, display, width, height),
    rest,
    spare({ seconds, late, behind, swapping }: Timing, display: number, width: number, height: number): 'sharpness' | 'world' | null {
      long = seconds < LONG_FRAME ? 0 : long + 1;
      if (long > 0 && long <= MOST_STALLS) return null;
      const sharper = at(over, display, width, height) > at(1, display, width, height);
      const hard = late || (sharper && behind);
      if (!hard) grace = Math.min(GRACE, grace + seconds);
      else if (swapping && grace > 0) {
        grace = Math.max(0, grace - seconds);
        return null;
      }
      slow = hard ? slow + (long > 0 ? LONG_COUNTS : 1) : Math.max(0, slow - 2);
      if (slow <= SLOW_FRAMES) return null;
      slow = 0;
      if (!sharper) return 'world';
      over = 1;
      return 'sharpness';
    },
  };
}
