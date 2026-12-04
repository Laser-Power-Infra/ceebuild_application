import type { Config } from 'tailwindcss';

// Theme tokens used by the shared table kit (src/components/data-table, src/components/ui),
// copied from GMD. Values live in globals.css as RGB triplets so opacity modifiers work.
const token = (name: string) => `rgb(var(--${name}-rgb) / <alpha-value>)`;

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/modules/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // Ceebuild UI (App Preview 03-12-2026): fonts, card shadow and colours of the preview, so the older
      // Tailwind screens inside the new shell look the same as the new ones. Visual only.
      fontFamily: {
        sans: ['"Noto Sans"', '"Noto Sans Devanagari"', '"Noto Sans Bengali"', '"Noto Sans Oriya"', '"Segoe UI"', 'system-ui', 'sans-serif'],
        head: ['Manrope', '"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'Consolas', 'monospace'],
      },
      boxShadow: {
        cb: '0 1px 2px rgba(20,30,60,.06), 0 4px 14px rgba(20,30,60,.06)',
      },
      colors: {
        // Every blue-* class follows the role colour of the shell (Admin navy, Office teal, Production orange,
        // Accounts purple); the scale is set per role in globals.css.
        blue: Object.fromEntries(
          ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'].map((k) => [k, `rgb(var(--cb-blue-${k}) / <alpha-value>)`]),
        ),
        cb: {
          bg: '#F3F5F9',
          surface: '#FFFFFF',
          'surface-2': '#F7F8FB',
          line: '#E1E5EE',
          fg: '#18202F',
          muted: '#5D6779',
          faint: '#8C95A6',
          solid: 'rgb(var(--cb-blue-600) / <alpha-value>)',
          soft: 'rgb(var(--cb-blue-100) / <alpha-value>)',
          ok: '#15803D',
          'ok-soft': '#E3F4E8',
          warn: '#B45309',
          'warn-soft': '#FCF0DC',
          bad: '#B91C1C',
          'bad-soft': '#FBE4E4',
          idle: '#6B7280',
          'idle-soft': '#ECEEF2',
        },
        border: token('border'),
        input: token('input'),
        ring: token('ring'),
        background: token('background'),
        foreground: token('foreground'),
        card: { DEFAULT: token('card'), foreground: token('foreground') },
        popover: { DEFAULT: token('popover'), foreground: token('foreground') },
        primary: { DEFAULT: token('primary'), foreground: token('primary-foreground') },
        secondary: { DEFAULT: token('secondary'), foreground: token('foreground') },
        muted: { DEFAULT: token('muted'), foreground: token('muted-foreground') },
        accent: { DEFAULT: token('accent'), foreground: token('foreground') },
        destructive: { DEFAULT: token('destructive'), foreground: token('primary-foreground') },
      },
    },
  },
  plugins: [],
};

export default config;
