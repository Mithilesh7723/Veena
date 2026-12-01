/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      screens: {
        'short-land': { raw: '(orientation: landscape) and (max-height: 540px)' },
      },
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        glass: {
          light: "rgba(255, 255, 255, 0.08)",
          medium: "rgba(255, 255, 255, 0.12)",
          heavy: "rgba(255, 255, 255, 0.18)",
          border: "rgba(255, 255, 255, 0.15)",
          highlight: "rgba(255, 255, 255, 0.35)",
          dark: "rgba(10, 10, 14, 0.72)",
        },
        audiophile: {
          gold: "#D4AF37",
          amber: "#FFB020",
          cyan: "#00F0FF",
          purple: "#A855F7",
          emerald: "#10B981",
        }
      },
      backdropBlur: {
        '2xs': '2px',
        '3xl': '64px',
        '4xl': '96px',
      },
      boxShadow: {
        'glass-sm': '0 4px 16px 0 rgba(0, 0, 0, 0.37), inset 0 1px 1px 0 rgba(255, 255, 255, 0.15)',
        'glass-md': '0 8px 32px 0 rgba(0, 0, 0, 0.45), inset 0 1px 2px 0 rgba(255, 255, 255, 0.25)',
        'glass-lg': '0 16px 48px 0 rgba(0, 0, 0, 0.6), inset 0 1px 3px 0 rgba(255, 255, 255, 0.3)',
        'glow-cyan': '0 0 24px rgba(0, 240, 255, 0.45)',
        'glow-purple': '0 0 24px rgba(168, 85, 247, 0.45)',
      },
      animation: {
        'ambient-pulse': 'ambientPulse 14s ease-in-out infinite alternate',
        'spin-slow': 'spin 20s linear infinite',
        'shake': 'shake 0.5s cubic-bezier(.36,.07,.19,.97) both',
      },
      keyframes: {
        ambientPulse: {
          '0%': { transform: 'scale(1) translate(0px, 0px)' },
          '50%': { transform: 'scale(1.15) translate(20px, -20px)' },
          '100%': { transform: 'scale(1.05) translate(-15px, 25px)' },
        },
        shake: {
          '10%, 90%': { transform: 'translate3d(-2px, 0, 0)' },
          '20%, 80%': { transform: 'translate3d(4px, 0, 0)' },
          '30%, 50%, 70%': { transform: 'translate3d(-6px, 0, 0)' },
          '40%, 60%': { transform: 'translate3d(6px, 0, 0)' },
        }
      }
    },
  },
  plugins: [],
}
