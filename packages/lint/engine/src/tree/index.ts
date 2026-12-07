// `@api-spec/lint-engine/tree`: the tree engine (design chapter 16 §16.5): compiler, walk kernel, node view, rule contexts
// and the v1 adapter. Its own entry, so a run without native rules (Spectral rulesets on the automaton) does not load
// it; the engine loads it for native rules (`tree-route.ts`), the gates, benches and rule tests import it.

export { Compiler, STATE_LIMIT } from "./compile.ts"
export { Frame } from "./frame.ts"
export { programFor, runTree, TreeRun, type TreeRunInput, type WalkKernel } from "./run.ts"
export { treeRule } from "./rules.ts"
export { Walker, type FollowTarget } from "./walker.ts"
export { Kernel } from "./kernel.ts"
export { adaptNative, adaptNatives, V1Host } from "./v1.ts"
export { Sink } from "../sink.ts"
