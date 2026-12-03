// Stații GTFS reale (https://live.transportlocal.ro/gtfs.zip) din jurul celor două intersecții
// și regulile de mapare azimut-intare -> fază semafor.

export const LIVE_BUSES_URL = 'https://live.transportlocal.ro/journeys.json';

export const INTERSECTION_COORDS = {
  // Intersecția 1 (4 faze, 140s): Piața Trandafirilor - Str. Revoluției (Catedrală)
  int1: {
    id: 'int1',
    lat: 46.546417,
    lon: 24.563583,
  },
  // Intersecția 2 (3 faze, 90s + parcare Petru Maior): Bernády György - Papiu Ilarian - N. Iorga
  int2: {
    id: 'int2',
    lat: 46.546472,
    lon: 24.568722,
  },
};

/**
 * Stațiile din apropierea intersecțiilor:
 * - role:
 *   - 'upstream': stație chiar ÎNAINTE de linia de stop a unei faze (ex. 569 Nicolae Iorga -> Faza 1 Est la INT2).
 *                 Când autobuzul stă în stație sau intră în ea din amonte, NU tragem concluzii false.
 *                 Când PLEACĂ din stație spre centru (d < 38m), confirmă VERDE!
 *   - 'downstream': stație imediat DUPĂ intersecție (ex. 568 Papiu Ilarian -> după traversarea INT2 dinspre Vest).
 *                   Când autobuzul stă sau pleacă de aici, a trecut deja de semafor!
 *   - 'nearby': stație adiacentă pe coridor; staționarea aici este ignorată ca să nu fie confundată cu ROȘU.
 */
export const NEARBY_BUS_STOPS = [
  {
    id: '569',
    name: 'Nicolae Iorga',
    lat: 46.546637,
    lon: 24.569284,
    intId: 'int2',
    role: 'upstream',
    phaseIndex: 0, // Faza 1 Est (Nicolae Iorga -> Centru) la INT2
    distToInt: 46.7,
    dwellRadiusMeters: 24,
  },
  {
    id: '568',
    name: 'Papiu Ilarian',
    lat: 46.546635,
    lon: 24.569389,
    intId: 'int2',
    role: 'downstream',
    phaseIndex: 2, // Faza 3 Vest (Bernády -> Nicolae Iorga) la INT2
    distToInt: 54.1,
    dwellRadiusMeters: 25,
  },
  {
    id: '636',
    name: 'Târgului',
    lat: 46.545934,
    lon: 24.564824,
    intId: 'int1',
    role: 'nearby',
    distToInt: 109.0,
    dwellRadiusMeters: 24,
  },
  {
    id: '565',
    name: 'Piața Teatrului',
    lat: 46.545559,
    lon: 24.562031,
    intId: 'int1',
    role: 'nearby',
    distToInt: 152.2,
    dwellRadiusMeters: 26,
  },
  {
    id: '572',
    name: 'Revoluției',
    lat: 46.547999,
    lon: 24.564417,
    intId: 'int1',
    role: 'nearby',
    distToInt: 187.1,
    dwellRadiusMeters: 25,
  },
  {
    id: '571',
    name: 'Evidența Populației',
    lat: 46.547494,
    lon: 24.560371,
    intId: 'int1',
    role: 'nearby',
    distToInt: 273.3,
    dwellRadiusMeters: 25,
  },
  {
    id: '563',
    name: 'Piața Trandafirilor',
    lat: 46.543753,
    lon: 24.560285,
    intId: 'int1',
    role: 'nearby',
    distToInt: 389.1,
    dwellRadiusMeters: 25,
  },
  {
    id: '635',
    name: 'Bolyai Farkas',
    lat: 46.542659,
    lon: 24.565271,
    intId: 'int1',
    role: 'nearby',
    distToInt: 437.3,
    dwellRadiusMeters: 25,
  },
];

/**
 * Reguli de mapare: azimutul dinspre centru spre brațul de intrare (unde se află autobuzul la intrare)
 * și direcția de deplasare (heading) către intersecție -> phaseIndex în INTERSECTIONS.
 */
export const APPROACH_PHASE_RULES = {
  // Intersecția 1 (4 faze): Piața Trandafirilor - Str. Revoluției
  int1: [
    {
      phaseIndex: 0, // Faza 1: Est (dinspre Papiu / INT2)
      armId: 'east',
      label: 'Est (Trandafirilor)',
      azimuthStart: 55,
      azimuthEnd: 145,
      headingStart: 225,
      headingEnd: 335,
    },
    {
      phaseIndex: 1, // Faza 2: Sud (Catedrală / Piața Trandafirilor Sud -> Nord/NV)
      armId: 'south',
      label: 'Sud (Catedrală)',
      azimuthStart: 145,
      azimuthEnd: 225,
      headingStart: 280,
      headingEnd: 45,
    },
    {
      phaseIndex: 2, // Faza 3: Vest (Piața Trandafirilor / Evidența Populației -> Est)
      armId: 'west',
      label: 'Vest (Centru)',
      azimuthStart: 225,
      azimuthEnd: 330,
      headingStart: 50,
      headingEnd: 155,
    },
    {
      phaseIndex: 3, // Faza 4: Nord (Str. Revoluției Nord -> Sud/SV)
      armId: 'north',
      label: 'Nord (Revoluției)',
      azimuthStart: 330,
      azimuthEnd: 55,
      headingStart: 145,
      headingEnd: 255,
    },
  ],
  // Intersecția 2 (3 faze): Bernády György - Papiu Ilarian - N. Iorga (fără plecare din Nord / parcare Petru Maior)
  int2: [
    {
      phaseIndex: 0, // Faza 1: Est (Str. Nicolae Iorga)
      armId: 'east',
      label: 'Est (N. Iorga)',
      azimuthStart: 25,
      azimuthEnd: 120,
      headingStart: 195,
      headingEnd: 300,
    },
    {
      phaseIndex: 1, // Faza 2: Sud (Str. Al. Papiu Ilarian)
      armId: 'south',
      label: 'Sud (Papiu)',
      azimuthStart: 120,
      azimuthEnd: 215,
      headingStart: 300,
      headingEnd: 50,
    },
    {
      phaseIndex: 2, // Faza 3: Vest (Str. Bernády György - ax principal 45s)
      armId: 'west',
      label: 'Vest (Bernády 45s)',
      azimuthStart: 215,
      azimuthEnd: 315,
      headingStart: 15,
      headingEnd: 130,
    },
  ],
};
