export interface TeamSpec {
  id: string;
  code: string;
  name: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  haloColor: string;
  drivers: [
    { name: string; code: string; number: number },
    { name: string; code: string; number: number },
  ];
}

export const FICTIONAL_TEAMS: readonly TeamSpec[] = [
  {
    id: 'kizil-oklar',
    code: 'KOR',
    name: 'Kızıl Oklar Racing',
    primaryColor: '#c81d25',
    secondaryColor: '#14161a',
    accentColor: '#f5b700',
    haloColor: '#1b1d22',
    drivers: [
      { name: 'Kerem Demir', code: 'DEM', number: 7 },
      { name: 'Emre Yılmazer', code: 'YLM', number: 19 },
    ],
  },
  {
    id: 'borealis',
    code: 'BOR',
    name: 'Borealis GP',
    primaryColor: '#0e6ba8',
    secondaryColor: '#dceeff',
    accentColor: '#00d1ff',
    haloColor: '#0a2342',
    drivers: [
      { name: 'Mika Lindholm', code: 'LIN', number: 3 },
      { name: 'Soren Halvorsen', code: 'HAL', number: 24 },
    ],
  },
  {
    id: 'alabaster',
    code: 'ALA',
    name: 'Alabaster Motorsport',
    primaryColor: '#e8edf2',
    secondaryColor: '#1d3557',
    accentColor: '#e63946',
    haloColor: '#1d3557',
    drivers: [
      { name: 'Matteo Conti', code: 'CON', number: 12 },
      { name: 'Lucas Moreau', code: 'MOR', number: 41 },
    ],
  },
  {
    id: 'solstice',
    code: 'SOL',
    name: 'Solstice Engineering',
    primaryColor: '#ff6b1a',
    secondaryColor: '#1b1f24',
    accentColor: '#2ec4b6',
    haloColor: '#1b1f24',
    drivers: [
      { name: 'David Bennett', code: 'BEN', number: 5 },
      { name: 'Arda Kaya', code: 'KAY', number: 28 },
    ],
  },
  {
    id: 'obsidian',
    code: 'OBS',
    name: 'Obsidian Apex Team',
    primaryColor: '#1a1d24',
    secondaryColor: '#364152',
    accentColor: '#22d3ee',
    haloColor: '#22d3ee',
    drivers: [
      { name: 'Kenji Takahashi', code: 'TAK', number: 11 },
      { name: 'Liam Foster', code: 'FOS', number: 33 },
    ],
  },
  {
    id: 'valerian',
    code: 'VAL',
    name: 'Valerian Scuderia',
    primaryColor: '#0f5c4d',
    secondaryColor: '#0a2a24',
    accentColor: '#d4af37',
    haloColor: '#0a2a24',
    drivers: [
      { name: 'Diego Navarro', code: 'NAV', number: 14 },
      { name: 'Hugo Martin', code: 'MAR', number: 52 },
    ],
  },
  {
    id: 'meridian',
    code: 'MER',
    name: 'Meridian Grand Prix',
    primaryColor: '#5c3d99',
    secondaryColor: '#1b1530',
    accentColor: '#f72585',
    haloColor: '#1b1530',
    drivers: [
      { name: 'Noah Lindqvist', code: 'LNQ', number: 22 },
      { name: 'Caner Aydın', code: 'AYD', number: 64 },
    ],
  },
  {
    id: 'cobalt',
    code: 'COB',
    name: 'Cobalt Dynamics',
    primaryColor: '#1e3a8a',
    secondaryColor: '#0f172a',
    accentColor: '#facc15',
    haloColor: '#0f172a',
    drivers: [
      { name: 'Tomasz Nowak', code: 'NOW', number: 8 },
      { name: 'Victor Silva', code: 'SIL', number: 77 },
    ],
  },
  {
    id: 'stratos',
    code: 'STR',
    name: 'Stratos Racing Works',
    primaryColor: '#7f8c8d',
    secondaryColor: '#1c242b',
    accentColor: '#ff4d6d',
    haloColor: '#1c242b',
    drivers: [
      { name: 'Jonas Weber', code: 'WEB', number: 16 },
      { name: 'Yiğit Aksoy', code: 'AKS', number: 88 },
    ],
  },
  {
    id: 'aurelia',
    code: 'AUR',
    name: 'Aurelia Competition',
    primaryColor: '#b45309',
    secondaryColor: '#1c1917',
    accentColor: '#fde047',
    haloColor: '#1c1917',
    drivers: [
      { name: 'Antoine Bernard', code: 'BER', number: 20 },
      { name: 'Samet Çelik', code: 'CLK', number: 91 },
    ],
  },
];
