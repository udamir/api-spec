// The tag patterns of yaml-ast-parser's loader, as written there (`PATTERN_TAG_HANDLE`, `PATTERN_TAG_URI`,
// `PATTERN_FLOW_INDICATORS`).

/* oxlint-disable no-useless-escape -- the patterns are kept character for character */
export const TAG_HANDLE = /^(?:!|!!|![a-z\-]+!)$/i
export const TAG_URI = /^(?:!|[^,\[\]\{\}])(?:%[0-9a-f]{2}|[0-9a-z\-#;\/\?:@&=\+\$,_\.!~\*'\(\)\[\]])*$/i
export const FLOW_INDICATORS = /[,\[\]\{\}]/
/* oxlint-enable no-useless-escape */
