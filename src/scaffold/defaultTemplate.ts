/**
 * Built-in `default` template (HLD §2.3), used when the tree has no `templates/default/`.
 * Placeholders: `{{opId}}` and `{{Op}}`; a literal `{{` is written `\{{`. Shared references (`../..`) are never substituted.
 */
export const DEFAULT_TEMPLATE: Record<string, string> = {
  'operation.yaml': [
    "summary: '{{opId}}'",
    'parameters:',
    '  - name: X-Tenant-Id',
    '    in: header',
    '    required: true',
    '    schema:',
    '      $ref: ../../shared/types/TenantId.yaml',
    'responses:',
    "  '200':",
    '    description: OK',
    '    content:',
    '      application/json:',
    '        schema:',
    "          $ref: './schemas/{{Op}}Response.yaml'",
    "  '400':",
    '    description: Bad request',
    '    content:',
    '      application/json:',
    '        schema:',
    '          $ref: ../../shared/errors/ValidationError.yaml',
    '  default:',
    '    description: Error',
    '    content:',
    '      application/json:',
    '        schema:',
    '          $ref: ../../shared/errors/Error.yaml',
    '',
  ].join('\n'),
  'schemas/{{Op}}Response.yaml': [
    'type: object',
    "description: 'Response of {{opId}}'",
    'properties: {}',
    '',
  ].join('\n'),
};
