// The ipv4 format as the usual dotted-quad expression. The checkers of format-*.ts were measured against it and
// none was faster, so it stays a regular expression.

/** ipv4: four dot-separated decimal octets, each one to three digits with a value up to 255. */
export const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/
