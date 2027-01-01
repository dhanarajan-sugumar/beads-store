/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ivory: '#FBF5F4', // Warm rose-pearl / blush alabaster canvas
        surface: '#F4EAE8', // Soft dusty-rose silk header
        ink: '#232024', // Soft editorial charcoal
        muted: '#6E6367', // Warm charcoal-taupe
        border: {
          DEFAULT: '#E8D5D3',
          light: '#F3E7E5',
        },
        plum: {
          DEFAULT: '#232024', // Soft charcoal for announcement bar & footer
          dark: '#19161A',
          light: '#353037',
        },
        oxblood: {
          DEFAULT: '#232024', // Charcoal primary CTA
          hover: '#353037',
          light: '#474049',
        },
        gold: {
          DEFAULT: '#C0848A', // Luminous rose gold
          light: '#D8A3A8',
          dark: '#9E5E66',
        },
        dark: '#232024',
        primary: {
          50: '#FBF5F4',
          100: '#F4EAE8',
          200: '#E8D5D3',
          300: '#D8B8B5',
          400: '#C0848A',
          500: '#9E5E66',
          600: '#353037',
          700: '#2D292E',
          800: '#232024',
          900: '#19161A',
        },
      },
      fontFamily: {
        display: ['Marcellus', '"Cormorant Garamond"', 'Georgia', 'serif'],
        serif: ['"Cormorant Garamond"', 'Georgia', 'serif'],
        sans: ['Jost', 'system-ui', 'sans-serif'],
      },
      screens: {
        xs: '420px',
      },
    },
  },
  plugins: [],
};
