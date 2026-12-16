// A copy of JSON data, shared objects shared in the copy as `structuredClone` keeps them. `structuredClone` recurses
// in V8 and throws a RangeError on data nested deeper than its stack; such data is copied with an explicit stack.

type Container = Record<string, unknown> | unknown[]

const isContainer = (value: unknown): value is Container => typeof value === "object" && value !== null

const emptyLike = (value: Container): Container =>
  Array.isArray(value) ? Array.from<unknown>({ length: value.length }) : {}

/** The copy of JSON data with an explicit stack (objects and arrays; any other value is kept). */
export const iterativeClone = (root: unknown): unknown => {
  if (!isContainer(root)) return root
  const copies = new Map<object, Container>()
  const top = emptyLike(root)
  copies.set(root, top)
  const stack: [Container, Container][] = [[root, top]]
  for (let pair = stack.pop(); pair !== undefined; pair = stack.pop()) {
    const [source, target] = pair
    for (const key of Object.keys(source)) {
      const value: unknown = Reflect.get(source, key)
      if (!isContainer(value)) {
        Reflect.set(target, key, value)
        continue
      }
      let copy = copies.get(value)
      if (copy === undefined) {
        copy = emptyLike(value)
        copies.set(value, copy)
        stack.push([value, copy])
      }
      Reflect.set(target, key, copy)
    }
  }
  return top
}

/** `structuredClone`, or the iterative copy for data nested deeper than its stack. */
export const deepClone = (root: unknown): unknown => {
  try {
    return structuredClone(root)
  } catch (error) {
    if (error instanceof RangeError) return iterativeClone(root)
    throw error
  }
}
