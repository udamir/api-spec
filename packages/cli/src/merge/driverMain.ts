#!/usr/bin/env node
/** Process entry of the git merge driver (`dist/aspec-merge-file.mjs`). */
import { mergeDriverPlaceholder } from './placeholder.ts';

process.exitCode = mergeDriverPlaceholder((text) => {
  process.stderr.write(text);
});
