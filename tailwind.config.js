import defaultColors from 'tailwindcss/colors.js';

/**
 * UI palette saturation. 1.0 = stock Tailwind; lower = calmer UI.
 * Every Tailwind color scale (cyan, amber, emerald, …) is desaturated by this factor in HSL.
 * Canvas/entity colors defined in data (hex) are not affected.
 */
const UI_SATURATION = 0.75;

const PALETTES = [
  'slate', 'gray', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber', 'yellow', 'lime', 'green',
  'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
];

function desaturateHex(hex, factor) {
  const n = parseInt(hex.slice(1), 16);
  let r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, sat = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  sat *= factor;
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (sat === 0) { r = g = b = l; } else {
    const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3); g = hue2rgb(p, q, h); b = hue2rgb(p, q, h - 1 / 3);
  }
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

const mutedColors = Object.fromEntries(
  PALETTES.map((name) => [
    name,
    Object.fromEntries(Object.entries(defaultColors[name]).map(([k, v]) => [k, desaturateHex(v, UI_SATURATION)])),
  ])
);


/**
 * Game UI palette (matched to the in-game Building pop-up, Dec 2026).
 * These scales replace the muted Tailwind ones so existing class names (slate-900, cyan-500, …) pick up the game look.
 */
const scale = (a) => Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((k, i) => [k, a[i]]));
const GAME_SLATE = scale(['#EEF5F9', '#DCE9F0', '#C4DBE6', '#A9C6D4', '#8AB5C7', '#5F8396', '#3B5166', '#24374A', '#172638', '#0D1624', '#070B1A']);
const GAME_CYAN = scale(['#E6FBFD', '#C2F3F8', '#8FE7F0', '#5AD6E3', '#27C3D4', '#0FAFC1', '#0C8FA0', '#0A6E7E', '#08505E', '#063A47', '#042936']);
const GAME_GOLD = scale(['#FDF7E6', '#FAEBC2', '#F4D98A', '#EDC655', '#E2B230', '#D6A019', '#B08212', '#85620E', '#5C440B', '#3A2C0A', '#241B07']);
const GAME_PURPLE = scale(['#F7F0FF', '#EEE0FF', '#DFC4FF', '#CDA3FF', '#B877FF', '#A64DFF', '#8A35E0', '#6C27B3', '#4E1C82', '#33135A', '#1F0B38']);
const GAME_GREEN = scale(['#EEFBF3', '#D6F5E3', '#AEEBC8', '#7BDDA6', '#4FD08A', '#2FC372', '#24A05D', '#1C7C49', '#145A35', '#0D3B23', '#072315']);
const GAME_CRIMSON = scale(['#FDEEF1', '#FAD3DB', '#F4A9B8', '#EC7F95', '#E25A73', '#C73A5A', '#982340', '#7A1B33', '#5C1426', '#3E0E1A', '#2C0A14']);
const GAME_BLUE = scale(['#E6F0FC', '#C0D9F7', '#8DBBF0', '#5A9CE8', '#2B80E0', '#0063D6', '#004FAB', '#003E8A', '#002D64', '#001B41', '#00112A']);
/** Border-only slate: hairlines carry the pop-up's cyan tint (#0FAFC1 at ~20–35% over the panel navy). */
const GAME_BORDER_SLATE = scale(['#EEF5F9', '#DCE9F0', '#A9C6D4', '#6FA6B5', '#3F8797', '#2A7383', '#1F6070', '#185464', '#11404F', '#0E2635', '#08121F']);

const GAME_COLORS = {
  slate: GAME_SLATE, gray: GAME_SLATE, zinc: GAME_SLATE, neutral: GAME_SLATE,
  cyan: GAME_CYAN, teal: GAME_CYAN,
  amber: GAME_GOLD, yellow: GAME_GOLD,
  violet: GAME_PURPLE, purple: GAME_PURPLE,
  emerald: GAME_GREEN, green: GAME_GREEN,
  rose: GAME_CRIMSON, red: GAME_CRIMSON,
  blue: GAME_BLUE,
  game: {
    void: '#070B1A', panel: '#0D1624', card: '#132137', frame: '#154557',
    cyan: '#0FAFC1', gold: '#D6A019', purple: '#A64DFF', green: '#2FC372', crimson: '#982340', ember: '#DB533C',
    blue: '#0063D6', muted: '#8AB5C7', ice: '#ABD0E2',
  },
};

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    colors: {
      inherit: 'inherit',
      current: 'currentColor',
      transparent: 'transparent',
      black: '#000000',
      white: '#ffffff',
      ...mutedColors,
      ...GAME_COLORS,
    },
    borderColor: ({ theme }) => ({
      ...theme('colors'),
      DEFAULT: 'rgba(15, 175, 193, 0.3)',
      slate: GAME_BORDER_SLATE, gray: GAME_BORDER_SLATE, zinc: GAME_BORDER_SLATE, neutral: GAME_BORDER_SLATE,
    }),
    // Game UI is square-cornered; only pills / dots stay round.
    borderRadius: {
      none: '0', sm: '0', DEFAULT: '0', md: '0', lg: '0', xl: '0', '2xl': '0', '3xl': '0', full: '9999px',
    },
    // Panels get the pop-up's 2px dark outer frame plus a soft drop shadow.
    fontFamily: {
      sans: ['Oxanium', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      mono: ['Oxanium', 'ui-monospace', 'monospace'],
      code: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
    },
    extend: {
      boxShadow: {
        xl: '0 0 0 2px rgba(13, 22, 36, 0.95), 0 8px 24px rgba(0, 0, 0, 0.4)',
        '2xl': '0 0 0 2px rgba(13, 22, 36, 0.95), 0 12px 32px rgba(0, 0, 0, 0.5)',
      },
      colors: {
        ocean: {
          950: '#060d17',
          900: '#0a192f',
          800: '#0f2744',
          700: '#173b64',
          600: '#1e4e85',
        },
        behemoth: {
          hull: '#3b82f6',
          metal: '#1e293b',
          glow: '#60a5fa',
        },
        danger: {
          ram: '#ef4444',
          tilt: '#f97316',
        }
      }
    },
  },
  plugins: [],
}
