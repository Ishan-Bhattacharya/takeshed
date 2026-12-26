let last = 0

/** A number for one press, drag or key, so that everything it changes is undone together. */
export const newGesture = (): number => ++last
