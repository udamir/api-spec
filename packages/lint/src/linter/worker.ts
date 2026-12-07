// The lint worker's entry (`pool.ts` starts it as a child process): serves the calling process's tasks over the IPC
// channel (`serve.ts`).

import { processPort, serve } from "./serve.ts"

const port = processPort(process)
if (port !== undefined) serve(port)
