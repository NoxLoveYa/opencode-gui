export function smooth(omega: number) {
  let value = 0;
  let rate = 0;
  return {
    set(v: number) {
      value = v;
      rate = 0;
      return v;
    },
    to(target: number, dt: number, w = omega) {
      const steps = Math.max(1, Math.ceil(dt * 120));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        rate += ((target - value) * w * w - 2 * w * rate) * h;
        value += rate * h;
      }
      return value;
    },
  };
}
