/**
 * The add-on's own soft palette: blush, rose, lilac and peach. One family in
 * each theme, every fill with the ink that reads on it (cyclePalette.test.ts).
 *
 * Dark is drawn separately, on plum: darkening the light washes turned pink
 * to maroon and peach to brown.
 *
 * The hexes live here and nowhere else in the add-on.
 */

export const CYCLE_PALETTE = {
  light: {
    /** Sheet icon tiles: white glyph in both themes. */
    tile: '#C4457A',
    primary: '#C03E75',
    onPrimary: '#FFFFFF',
    /** Pink as text or an icon on a card or the canvas. */
    accent: '#A8336A',
    blush: '#FCE7EF',
    onBlush: '#97285C',
    hero: '#FFF1F6',
    heroEdge: '#F7D9E5',
    petal: '#F8CFDF',
    petalInner: '#FBE0EA',
    pollen: '#EFC37E',
    track: '#F9E2EB',
    period: '#C9406F',
    onPeriod: '#FFFFFF',
    periodSoft: '#FADBE5',
    onPeriodSoft: '#97285C',
    periodEdge: '#E489AB',
    best: '#7C5CBA',
    onBest: '#FFFFFF',
    /** Egg release only: the one gold day, so it stands out from pink, purple and peach. */
    egg: '#F2C230',
    onEgg: '#4A3200',
    fertile: '#DCCDF3',
    onFertile: '#4B2E86',
    maybe: '#F1EAFB',
    onMaybe: '#5A3D94',
    care: '#F7C6AE',
    onCare: '#743013',
    protect: '#FCEDE5',
    onProtect: '#7E3D20',
    late: '#E4DCE3',
    onLate: '#4F4252',
  },
  dark: {
    tile: '#C4457A',
    primary: '#F2A0C0',
    onPrimary: '#3A1028',
    accent: '#F6B1CC',
    blush: '#3A2940',
    onBlush: '#F8BDD5',
    hero: '#221D33',
    heroEdge: '#3A3050',
    petal: '#4A3256',
    petalInner: '#372844',
    pollen: '#D9B27C',
    track: '#352D48',
    period: '#EE87AC',
    onPeriod: '#3A1028',
    periodSoft: '#4A2C48',
    onPeriodSoft: '#F8BDD5',
    periodEdge: '#C9759A',
    best: '#BBA2EE',
    onBest: '#23153F',
    egg: '#F7D04F',
    onEgg: '#3D2A00',
    fertile: '#5A4886',
    onFertile: '#EEE6FF',
    maybe: '#342C50',
    onMaybe: '#D5C6F5',
    care: '#EDB49A',
    onCare: '#43200F',
    protect: '#40354A',
    onProtect: '#F3CDBB',
    late: '#4B465C',
    onLate: '#E6E0EE',
  },
} as const;

export type CyclePalette = { readonly [K in keyof (typeof CYCLE_PALETTE)['light']]: string };
