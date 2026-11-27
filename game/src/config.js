// Shared tuning and visual identity for Skybound: Southern Circuit.

export const PALETTE = {
  navy: '#060a12',
  navyLight: '#0f1826',
  ink: '#eef4fb',
  inkDim: '#9fb2c8',
  amber: '#f2a93b',
  amberHot: '#ffca70',
  cyan: '#58d8e8',
  green: '#6ddf9a',
  red: '#ff5d5d',
  glass: 'rgba(12,20,32,0.72)',
};

/**
 * Aircraft handling constants.
 *
 * The airframe is a 1.5 t turboprop with real angular inertia: the rates below are the steady rates
 * a full deflection can hold at moderate speed, and the inertia/damping pairs decide how quickly
 * the aircraft gets there and how long it keeps going once the stick is released.
 */
export const FLIGHT = {
  mass: 1450,            // kg — out of a 1.5 t wing loading the weight is felt in every pull
  wingArea: 16.2,        // m^2
  maxThrust: 9200,       // N at full throttle, sea level, before speed falloff
  maxSpeedKmh: 470,
  stallSpeedKmh: 113,
  cruiseKmh: 320,

  // steady angular rates at full deflection, moderated by dynamic pressure
  rollRate: 2.05,        // rad/s — ~117 deg/s, a turboprop with mass behind it
  pitchRate: 0.75,
  yawRate: 0.30,

  // moments of inertia (kg m^2) and aerodynamic damping (N m per rad/s per Pa)
  inertiaRoll: 2300,
  inertiaPitch: 5200,
  inertiaYaw: 3900,
  dampRoll: 2.2,
  dampPitch: 4.5,
  dampYaw: 3.6,
  gLimit: 9.0,           // the wing stalls before the airframe is allowed to pull more than this

  // stability derivatives: weathervane, dihedral and aileron adverse yaw
  pitchStability: 1.35,  // nose-down moment per radian of angle of attack above trim
  yawStability: 2.40,    // nose-into-wind moment per radian of sideslip
  dihedral: 0.28,        // roll away from a sideslip
  adverseYaw: 0.09,
  trimAlpha: 0.045,      // radians — the angle of attack the airframe trims to hands-off

  stallAlpha: 0.27,      // ~15.5 degrees
  stallDrop: 0.62,       // lift lost past the break, as a fraction of peak

  liftSlope: 5.1,
  cd0: 0.030,
  inducedK: 0.055,
  fuelCapacity: 240,     // kg
  fuelBurnFull: 0.052,   // kg/s at full throttle, scaled by density
  gearDragBonus: 0.014,
  spool: 1.5,            // 1/s — how fast the engine answers the throttle lever
  vne: 470,              // never-exceed, km/h
};

export const KEY = {
  save: 'skybound.save.v1',
  settings: 'skybound.settings.v1',
};

export const DEFAULT_SETTINGS = {
  volume: 0.8,
  engine: 0.85,
  mouse: false,
  invert: false,
  hud: 1,
  quality: 'high',
  assist: true,
};
