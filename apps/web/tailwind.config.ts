import type { Config } from 'tailwindcss';
import colors from 'tailwindcss/colors';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#E54433',
          hover: '#D13D2E',
          muted: 'rgba(229,68,51,0.15)',
        },
        // Переменные Студии появляются только на десктопе. На узких экранах
        // те же компоненты сохраняют свои прежние оттенки и состояния.
        studio: {
          title: `var(--studio-ink, ${colors.zinc[100]})`,
          body: `var(--studio-ink, ${colors.zinc[200]})`,
          label: `var(--studio-ink, ${colors.zinc[300]})`,
          muted: `var(--studio-low, ${colors.zinc[400]})`,
          meta: `var(--studio-low, ${colors.zinc[500]})`,
          hint: `var(--studio-low, ${colors.zinc[600]})`,
          line: `var(--studio-line, ${colors.zinc[800]})`,
          control: `var(--studio-control, ${colors.zinc[700]})`,
          panel: 'var(--studio-paper, #161618)',
          inset: 'var(--studio-wash, #0C0C0E)',
          soft: `var(--studio-wash, ${colors.zinc[800]})`,
          hover: `var(--studio-hover, ${colors.zinc[700]})`,
          primary: 'var(--studio-primary, #E54433)',
          'primary-hover': 'var(--studio-primary-hover, #D13D2E)',
          accent: 'var(--studio-primary, #f7d155)',
          success: `var(--studio-success, ${colors.emerald[300]})`,
          warning: `var(--studio-warning, ${colors.amber[300]})`,
          danger: `var(--studio-danger, ${colors.red[400]})`,
          red: `var(--studio-danger, ${colors.rose[300]})`,
          blue: `var(--studio-blue, ${colors.sky[300]})`,
        },
        surface: {
          primary: '#0C0C0E',
          elevated: '#161618',
          card: '#1C1C1F',
          overlay: '#222225',
        },
      },
      fontFamily: {
        sans: ['var(--font-geist-sans)'],
        mono: ['var(--font-geist-mono)'],
      },
    },
  },
  plugins: [],
};

export default config;
