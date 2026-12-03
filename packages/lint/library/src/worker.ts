// The lint worker's entry (`pool.ts` starts it): serves the main thread's tasks (`serve.ts`).

import { parentPort, workerData } from "node:worker_threads"
import { serve } from "./serve.ts"

if (parentPort !== null) serve(parentPort, workerData)
