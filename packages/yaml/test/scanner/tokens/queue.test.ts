// The token queue: parallel typed arrays that grow when an insertion finds them full.

import { describe, expect, it } from "vite-plus/test"
import { KEY, SCALAR, TokenQueue } from "../../../src/scanner/tokens/queue.ts"

describe("token queue", () => {
  it("grows when an insertion finds it full and keeps the tokens in order", () => {
    const queue = new TokenQueue()
    for (let i = 0; i < 64; i++) queue.push(SCALAR, i, i + 1)
    queue.insert(10, KEY, 10, 10)
    expect(queue.tail - queue.head).toBe(65)
    expect([queue.kind[10], queue.start[11], queue.start[64]]).toEqual([KEY, 10, 63])
  })
})
