/** Versions stamped into every report. */
import packageJson from '../../package.json' with { type: 'json' };

/** Version of the report schema (`aspec rules --report-schema`). */
export const REPORT_SCHEMA_VERSION = '1';

/** The aspec version, from package.json. */
export const ASPEC_VERSION: string = packageJson.version;
