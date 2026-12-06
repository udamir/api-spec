// `isSelfReferencingAnchorRef` of `@stoplight/yaml`: an alias inside a node that carries the anchor it names. The
// original walks the alias's parents on every call, which is quadratic for aliases deep inside anchored nodes; here
// one walk of the tree counts the anchor names of the open ancestors and records the answer on each alias node.
// Aliases outside the tree (in a node an anchor kept that the tree does not hold) are answered by walking parents.

import { KIND, AstNode } from "./node.ts"

/** `style` bits of an alias node: answered, and the answer. */
const KNOWN = 16
const SELF = 32

/** Walking the parents, as `@stoplight/yaml` does. */
/* v8 ignore next 6 -- every alias the walk and the locator meet is in the tree */
const byParents = (alias: AstNode): boolean => {
  for (let node = alias.parent; node !== null; node = node.parent) {
    if (node.anchor !== undefined && node.anchor === alias.ref) return true
  }
  return false
}

/** The children of a node in the tree, a mapping's key and value included. */
const childrenOf = (node: AstNode): readonly unknown[] => {
  if (node.kind === KIND.MAPPING) return [node.key, node.value]
  return node.kind === KIND.MAP || node.kind === KIND.SEQ ? node.children : []
}

/** Records the answer of every alias in the tree under `root`. */
const answerTree = (root: AstNode): void => {
  const open = new Map<string, number>()
  const stack: (AstNode | string)[] = [root]
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    // a string closes the anchor of a node whose children are done
    if (typeof entry === "string") open.set(entry, Number(open.get(entry)) - 1)
    else visit(entry, open, stack)
  }
}

/** A node of the tree: its answer when it is an alias, its anchor opened, its children to visit. */
const visit = (node: AstNode, open: Map<string, number>, stack: (AstNode | string)[]): void => {
  if (node.kind === KIND.ANCHOR_REF) node.style |= KNOWN | ((open.get(node.ref) ?? 0) > 0 ? SELF : 0)
  if (node.anchor !== undefined) {
    open.set(node.anchor, (open.get(node.anchor) ?? 0) + 1)
    stack.push(node.anchor)
  }
  const children = childrenOf(node)
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i]
    // a child whose parent is another node is left to the parent walk
    if (child instanceof AstNode && child.parent === node) stack.push(child)
  }
}

/** Answers per document: the tree is walked once, on the first question. */
export class SelfReferences {
  readonly #root: unknown
  #answered = false

  constructor(root: unknown) {
    this.#root = root
  }

  /** True when the alias is inside a node carrying the anchor it names. */
  has(alias: AstNode): boolean {
    if (!this.#answered) {
      this.#answered = true
      // questions come only about aliases, so there is a tree
      /* v8 ignore next */
      if (this.#root instanceof AstNode) answerTree(this.#root)
    }
    /* v8 ignore next */
    if ((alias.style & KNOWN) === 0) return byParents(alias)
    return (alias.style & SELF) !== 0
  }
}
