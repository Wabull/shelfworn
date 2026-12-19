/** Whether this is a telephone. The app draws lightly for everybody away from the PC; here only telephones need it. */
export const phone = 'matchMedia' in globalThis && matchMedia('(pointer: coarse)').matches
