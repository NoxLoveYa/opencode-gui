const MOST_RATIO = 2;
const MOST_PIXELS = 5.2e6;
const SLOW_FRAMES = 45;
const LONGEST_COUNTED = 0.2;

export interface Timing {
  seconds: number;
  late: boolean;
  behind: boolean;
}

export function createSharpness() {
  let over = 2;
  let slow = 0;
  const at = (times: number, display: number, width: number, height: number) =>
    Math.min(display * times, MOST_RATIO, Math.sqrt(MOST_PIXELS / (width * height)));

  return {
    ratio: (display: number, width: number, height: number) => at(over, display, width, height),
    spare({ seconds, late, behind }: Timing, display: number, width: number, height: number): 'sharpness' | 'world' | null {
      const sharper = at(over, display, width, height) > at(1, display, width, height);
      const hard = late || (sharper && behind);
      slow = hard && seconds < LONGEST_COUNTED ? slow + 1 : Math.max(0, slow - 2);
      if (slow <= SLOW_FRAMES) return null;
      slow = 0;
      if (!sharper) return 'world';
      over = 1;
      return 'sharpness';
    },
  };
}
