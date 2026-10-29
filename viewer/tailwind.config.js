/*
 * The forked viewer components use stock Tailwind colour classes (slate, gray, black, white, ...). To theme them
 * without touching every component, those palettes resolve to CSS variables that `src/theme.css` defines for the
 * light and the dark theme.
 */
const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]
const themed = (name) => Object.fromEntries(shades.map((s) => [s, `rgb(var(--tw-${name}-${s}) / <alpha-value>)`]))

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{ts,tsx}', './vendor/api-doc-viewer/src/**/*.{ts,tsx}'],
  theme: {
    fontFamily: { mono: ['"Fira Code"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'] },
    extend: {
      colors: {
        black: 'rgb(var(--tw-black) / <alpha-value>)',
        white: 'rgb(var(--tw-white) / <alpha-value>)',
        slate: themed('slate'),
        gray: themed('gray'),
        red: themed('red'),
        green: themed('green'),
        yellow: themed('yellow'),
        blue: themed('blue'),
        sky: themed('sky'),
      },
    },
  },
  plugins: [],
}
