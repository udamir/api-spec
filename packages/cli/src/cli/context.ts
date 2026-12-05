/**
 * The contract between the CLI and its commands. A command file in `src/cli/commands/` exports
 * `register(program, ctx)`; its commander action calls `ctx.action(name, body)`. The CLI runs `body` after parsing,
 * with the resolved environment, and renders the `Report` it returns. Commands never write to the console.
 */
import type { Command } from 'commander';
import type { Report, RuleRegistry } from '../report/index.ts';
import type { ReportFormat } from '../report/render/index.ts';
import type { SchemaCatalog } from './catalog.ts';
import type { CliIo } from './io.ts';

export interface CommandEnv {
  /** Repository directory: `--cwd` resolved against the process directory */
  readonly cwd: string;
  /** Command-line arguments as given (for the report envelope) */
  readonly arguments: readonly string[];
  /** The clock, for the reference date's last fallback only (AD §4.6) */
  readonly clock: () => Date;
  readonly rules: RuleRegistry;
  readonly schemas: SchemaCatalog;
  readonly io: CliIo;
}

export interface CommandResult {
  readonly report: Report;
  /** A document the command produces (a schema, a diff): written to standard output, the report then goes to stderr or files */
  readonly document?: string;
  /**
   * Command-specific renderers that replace the generic one for a format (`diff` and `changelog` render their own
   * Markdown); the JSON report stays the source of truth.
   */
  readonly formats?: Readonly<Partial<Record<ReportFormat, (report: Report) => string>>>;
  /**
   * The command wrote its own output (`aspec lint`: the linter's formats, Spectral's and Redocly's): the report is
   * rendered only to the `--report` targets, never as the default text.
   */
  readonly written?: boolean;
}

export type CommandBody = (env: CommandEnv) => Promise<CommandResult>;

export interface ActionOptions {
  readonly writes?: boolean;
}

export interface CliContext {
  readonly rules: RuleRegistry;
  readonly schemas: SchemaCatalog;
  /**
   * Declares what the parsed command does; called from a commander action. `writes` marks a run that writes although
   * its command is read-only otherwise (`fix --write`): it recovers interrupted transactions first.
   */
  action(command: string, body: CommandBody, options?: ActionOptions): void;
}

export type RegisterCommand = (program: Command, ctx: CliContext) => void;

/** The shape of every module in `src/cli/commands/`. */
export interface CommandModule {
  readonly register: RegisterCommand;
}
