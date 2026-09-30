import { resourceOperationId } from '../../../src/layout/naming.ts';
const cases: [string, string, string][] = [
  ['delete', '/api/v1/core/symbols/{symbol_id}', 'deleteApiV1CoreSymbol'],
  ['get', '/api/v1/profiles/order-lifetime/export', 'getApiV1ProfilesOrderLifetimeExport'],
  ['post', '/api/v1/external-reporting/servers/{server_id}/reports/{report_id}/accounts', 'postApiV1ExternalReportingServerReportAccounts'],
  ['post', '/api/v1/markups/{profile_id}/import', 'postApiV1MarkupImport'],
];
let ok = true;
for (const [m, p, want] of cases) { const got = resourceOperationId(m, p); console.log(got === want ? 'ok  ' : 'FAIL', `${m.toUpperCase()} ${p} -> ${got}`); if (got !== want) ok = false; }
process.exit(ok ? 0 : 1);
