// The two things server/ reads at once: its own version, and whether Windows has a program.
export const readFileSync = () => JSON.stringify({ version: SHELFWORN_VERSION })
export const existsSync = () => false
