#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { loadSettings, type Mode, type Settings } from "./config.js";
import {
  cmdAttach,
  cmdAttachPhone,
  cmdClaude,
  cmdDoctor,
  cmdEnsure,
  cmdInstall,
  cmdKill,
  cmdNew,
  cmdProxy,
  cmdReload,
  cmdStart,
  cmdStatus,
  cmdStop,
  cmdUp,
} from "./commands.js";

const CLI_PATH = fileURLToPath(import.meta.url);

interface CommonOpts {
  port?: string;
  mode?: string;
  lan?: boolean;
  workDir?: string;
  fontSize?: string;
}

const MODES: Mode[] = ["tunnel", "lan"];

function settingsFrom(opts: CommonOpts): Settings {
  const overrides: Partial<Settings> = {};
  if (opts.port) overrides.port = Number(opts.port);
  if (opts.mode && MODES.includes(opts.mode as Mode)) {
    overrides.mode = opts.mode as Mode;
  }
  if (opts.lan) overrides.mode = "lan";
  if (opts.workDir) overrides.workDir = opts.workDir;
  if (opts.fontSize) overrides.fontSize = Number(opts.fontSize);
  return loadSettings(overrides);
}

const program = new Command();

program
  .name("spremote")
  .description(
    "Control your terminal / Claude Code sessions from your phone's browser.",
  )
  .version("0.1.0");

function withCommonOpts(cmd: Command): Command {
  return cmd
    .option("-p, --port <port>", "web terminal port")
    .option("-m, --mode <mode>", "tunnel | lan")
    .option("--lan", "shortcut for --mode lan")
    .option("--work-dir <dir>", "directory new windows open in")
    .option("--font-size <px>", "terminal font size on the phone (default 16)");
}

withCommonOpts(program.command("up"))
  .description("install (if needed) and start — the one-shot")
  .action((opts: CommonOpts) => cmdUp(settingsFrom(opts), CLI_PATH));

withCommonOpts(program.command("install"))
  .description("install dependencies and generate credentials")
  .action((opts: CommonOpts) => cmdInstall(settingsFrom(opts)));

withCommonOpts(program.command("start"))
  .description("start the web terminal and print the phone URL")
  .action((opts: CommonOpts) => cmdStart(settingsFrom(opts), CLI_PATH));

program
  .command("ensure")
  .description("quiet idempotent start; prints the phone URL (for hooks)")
  .action(() => cmdEnsure(loadSettings(), CLI_PATH));

withCommonOpts(program.command("reload"))
  .description("restart ttyd + proxy with current settings; tunnel URL stays")
  .action((opts: CommonOpts) => cmdReload(settingsFrom(opts), CLI_PATH));

program
  .command("stop")
  .description("stop the web terminal (tmux sessions keep running)")
  .action(() => cmdStop(loadSettings()));

program
  .command("status")
  .description("show what's running and the phone URL")
  .action(() => cmdStatus(loadSettings()));

program
  .command("attach")
  .description("attach your current terminal to the shared session")
  .action(() => cmdAttach(loadSettings()));

program
  .command("new [dir] [name]")
  .description("open a new Claude Code window in a directory")
  .action((dir: string | undefined, name: string | undefined) => {
    const s = loadSettings();
    cmdNew(s, dir || s.workDir, name);
  });

program
  .command("kill")
  .description("stop everything and kill the tmux server")
  .action(() => cmdKill(loadSettings()));

program
  .command("doctor")
  .description("check dependencies and settings")
  .action(() => cmdDoctor(loadSettings()));

// Hidden: invoked by ttyd for each phone connection.
program
  .command("__attach", { hidden: true })
  .action(() => cmdAttachPhone(loadSettings()));

// Hidden: the auth proxy process, spawned detached by `start`.
program
  .command("__proxy", { hidden: true })
  .action(() => cmdProxy(loadSettings()));

// `spremote claude [args…]` forwards everything after "claude" verbatim, so
// it's handled before commander gets a chance to parse claude's own flags.
if (process.argv[2] === "claude") {
  cmdClaude(loadSettings(), CLI_PATH, process.argv.slice(3));
} else {
  program.parseAsync(process.argv);
}
