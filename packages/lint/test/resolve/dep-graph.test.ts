import { describe, expect, it } from "vite-plus/test"
import { DepGraph } from "../../src/resolve/dep-graph.ts"

describe("DepGraph (dependency-graph 0.11.0 with cycles allowed)", () => {
  it("orders dependencies before dependants, in insertion order", () => {
    const graph = new DepGraph()
    graph.addNode("lonely")
    graph.addDependency("a", "b")
    graph.addDependency("a", "c")
    graph.addDependency("a", "b")
    graph.addDependency("b", "c")
    expect(graph.overallOrder()).toEqual(["lonely", "c", "b", "a"])
    expect(graph.dependenciesOf("a")).toEqual(["c", "b"])
    expect(graph.dependantsOf("c")).toEqual(["a", "b"])
    expect(graph.dependantsOf("lonely")).toEqual([])
  })

  it("tolerates cycles, also without a node nothing depends on", () => {
    const graph = new DepGraph()
    graph.addDependency("x", "y")
    graph.addDependency("y", "z")
    graph.addDependency("z", "x")
    expect(graph.overallOrder()).toEqual(["z", "y", "x"])
    expect(graph.dependantsOf("x")).toEqual(["y", "z"])
    expect(graph.dependenciesOf("x")).toEqual(["z", "y"])
  })
})
