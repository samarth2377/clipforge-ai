export const STUDIO_THEME = {
  fonts: {
    display: '"Space Grotesk", ui-sans-serif, system-ui, sans-serif',
    sans: '"Inter", ui-sans-serif, system-ui, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  },
  typography: {
    heroTitle: "font-display text-3xl sm:text-4xl font-bold tracking-tight text-white [text-wrap:balance]",
    pageTitle: "font-display text-2xl font-bold tracking-tight text-white",
    sectionTitle: "font-display text-base font-semibold tracking-tight text-white",
    cardTitle: "font-display text-sm font-semibold leading-snug text-white",
    body: "font-sans text-sm leading-relaxed text-slate-300",
    caption: "font-sans text-xs text-slate-400",
    metric: "font-mono tabular-nums text-xs",
  },
  palette: {
    canvas: "#09070F",
    surface: "#110E1C",
    surfaceElevated: "#181428",
    border: "rgba(76, 29, 149, 0.45)",
    accent: "#7C3AED",
  },
} as const;
