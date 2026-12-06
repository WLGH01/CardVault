/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "rgb(var(--cv-canvas) / <alpha-value>)",
        panel: "rgb(var(--cv-panel) / <alpha-value>)",
        "panel-subtle": "rgb(var(--cv-panel-subtle) / <alpha-value>)",
        inset: "rgb(var(--cv-inset) / <alpha-value>)",
        line: "rgb(var(--cv-line) / <alpha-value>)",
        "line-strong": "rgb(var(--cv-line-strong) / <alpha-value>)",
        ink: "rgb(var(--cv-ink) / <alpha-value>)",
        "ink-secondary": "rgb(var(--cv-ink-secondary) / <alpha-value>)",
        "ink-muted": "rgb(var(--cv-ink-muted) / <alpha-value>)",
        "ink-faint": "rgb(var(--cv-ink-faint) / <alpha-value>)",
        surface: {
          950: "rgb(var(--cv-inset) / <alpha-value>)",
          900: "rgb(var(--cv-panel) / <alpha-value>)",
          800: "rgb(var(--cv-panel-subtle) / <alpha-value>)",
          700: "rgb(var(--cv-hover) / <alpha-value>)",
        },
      },
    },
  },
  plugins: [],
};
