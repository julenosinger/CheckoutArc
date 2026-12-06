/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Space Grotesk"', 'sans-serif'],
        sans: ['"DM Sans"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'Menlo', 'monospace'],
      },
      colors: {
        ink: '#13213c',
        canvas: '#f7f5f2',
        field: '#f3f1ed',
        brand: '#1d6bf0',
        brandSoft: '#eaf1fe',
        mist: '#e9e6de',
      },
    },
  },
  plugins: [],
}

