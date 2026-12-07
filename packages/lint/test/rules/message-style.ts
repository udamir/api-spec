// The style guide check of native-profile messages in the unit tests (imported by the tests only): every report a
// native-profile rule makes in a test passes `messageStyleProblems` (`docs/rule-messages.md`), so the 100 % coverage
// of the native rules runs every native message through the guide.

import { messageStyleProblems } from "../../src/rules/native/messages.ts"

/** Throws when a native-profile message breaks the style guide. */
export const assertNativeStyle = (message: string): void => {
  const problems = messageStyleProblems(message)
  if (problems.length > 0) throw new Error(`Native message ${JSON.stringify(message)} ${problems.join(", ")}`)
}
