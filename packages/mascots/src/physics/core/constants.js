export const TICK = 1 / 120;
export const SUBSTEPS = 4;
export const H = TICK / SUBSTEPS;
export const MAX_FRAME = 0.1;

export const GRAVITY_REST = -9.81;
export const SPRING = 3600;
export const MAX_SPEED = 5;
export const SNAP = 0.15;
export const MAX_REEL = 0.0125;
export const MAX_CONTACT = 0.004;

export const TELEPORT_DISTANCE = 0.5;
export const TELEPORT_ANGLE = 1.6;

export const SHEET = {
  skirt: { stretch: 0.0012, squash: 0.002, bend: 0.001, shear: 0.002, max: 1.3, min: 0.55, open: 0.4 },
  apron: { stretch: 0.05, squash: 0.01, bend: 0.005, shear: 0.01, max: 1.12, min: 0.7, open: 0.16 },
};

export const FLARE_RATE = 4.19;
export const FLARE_RESPONSE = 6;

export const CALM_AFTER = 0.35;
export const CALM_RAMP = 1.1;
export const DISTURBED_FOR = 1.5;

export const MAX_TURN = 40;
export const MAX_TRAVEL = 6;

export const CLOSING_DRAG = 0.22;
export const CLOSING_TIME = 0.8;

export const CLOTH_FLOOR = 0.035;

export const LAYER_GAP = 0.012;

export const GUARD = { rise: 0.15, centre: 0.9, twist: 1.2, gap: 0.45, radius: 0.2, give: 0.02, slide: 0.12, push: 0.016, wake: 0.01, adrift: 0.05, wreck: 0.15, home: 240, pull: 0.006 };

export const CROSS_DEPTH = 0.07;
