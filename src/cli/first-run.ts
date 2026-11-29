// The first run without wtp offers to run setup. npm install can't print anything, so this is where the
// user learns about the second step.
import { setupPromptOff, turnSetupPromptOff } from "../core/config.js";
import { findLauncher, realFs, type FsDeps } from "../platform/launchers.js";
import { findOnPath, pathDirs } from "../platform/path-search.js";
import { hasIntegration, sessionShell, shellForSetup } from "../platform/shell-init.js";
import { setupCommand } from "./commands/setup.js";
import { canRunTui } from "./commands/tui.js";
import { askAnswer, type Answer, type Io } from "./io.js";
import type { Args } from "./main.js";

export const SETUP_QUESTION = "The wtp command, which moves your shell into a slot, is not set up yet.\nSet it up now?";
export const NEXT_WINDOWS = "Next: type wtp instead of worktree-pool.\n";
export const NEXT_POSIX = "Next: open a new terminal, then type wtp.\n";
const DECLINED = "OK, I won't ask again. Run \"worktree-pool setup\" any time.\n";
const NOT_SAVED = "! Could not save your answer in the global git config, so I will ask again.\n";
export const CANCEL_EXIT = 130;

export interface FirstRunDeps {
  fs: FsDeps;
  ask(question: string): Promise<Answer>;
  promptOff(cwd: string): Promise<boolean>;
  turnPromptOff(cwd: string): Promise<boolean>;
  // covered says whether the next step line replaces setup's own reload line.
  setup(io: Io, covered: () => Promise<boolean>): Promise<number>;
}

export type FirstRun = { stop: true } | { stop: false; nextStep: string | null };

export function defaultFirstRunDeps(): FirstRunDeps {
    return {
        fs: realFs,
        // The question goes to stderr. When that is redirected, nobody sees it, so don't wait for an answer.
        ask: async (question) => (process.stderr.isTTY
            ? askAnswer(question, { input: process.stdin, output: process.stderr }, { defaultYes: true })
            : "other"),
        promptOff: setupPromptOff,
        turnPromptOff: turnSetupPromptOff,
        setup: (io, covered) => setupCommand({ command: "setup", positionals: [], values: {} }, io, undefined, covered)
    };
}

// The commands a new user is likely to try first.
function asksBefore(args: Args): boolean {
    if (args.values.json) return false;
    if (args.command === "assign") return !args.values["no-cd"];
    return args.command === undefined || ["list", "ls", "switch"].includes(args.command);
}

// npx and npm scripts put node_modules/.bin on PATH. A global worktree-pool never lives there, and setup
// must not write the launchers there.
function globalEnv(io: Io): NodeJS.ProcessEnv {
    const dirs = pathDirs(io);
    const kept = dirs.filter((dir) => !/node_modules[\\/]\.bin[\\/]*$/i.test(dir));
    if (kept.length === dirs.length) return io.env;
    // Windows spells the variable "Path", and a copy of process.env no longer ignores case.
    const env = Object.fromEntries(Object.entries(io.env).filter(([key]) => key.toUpperCase() !== "PATH"));
    return { ...env, PATH: kept.join(io.platform === "win32" ? ";" : ":") };
}

// True when this shell can move: the run came through wtp, or wtp is set up for this kind of shell.
// A profile with the function counts, also in a shell that has not loaded it: setup would add nothing there.
async function shellHasWtp(io: Io, fs: FsDeps): Promise<boolean> {
    if (io.env.WTP_CWD_FILE) return true;
    if (io.platform === "win32" && !io.env.MSYSTEM) return findLauncher({ platform: io.platform, env: io.env, fs }) !== null;
    const shell = sessionShell(io.platform, io.env, io.home);
    return shell !== null && hasIntegration(shell, io);
}

// Without a global worktree-pool or a supported shell, the question would return on every run and fix nothing.
function setupCanHelp(io: Io, fs: FsDeps): boolean {
    if (!findOnPath("worktree-pool", { platform: io.platform, env: io.env, isFile: fs.isFile })) return false;
    return io.platform === "win32" || shellForSetup(io.platform, io.env, io.home) !== null;
}

export async function offerSetup(args: Args, io: Io, deps: FirstRunDeps): Promise<FirstRun> {
    const carryOn: FirstRun = { stop: false, nextStep: null };
    if (!asksBefore(args) || !canRunTui(io)) return carryOn;
    const global: Io = { ...io, env: globalEnv(io) };
    if (await shellHasWtp(global, deps.fs) || !setupCanHelp(global, deps.fs)) return carryOn;
    // Last, so that a run with wtp set up starts no git process.
    if (await deps.promptOff(io.cwd)) return carryOn;

    const answer = await deps.ask(SETUP_QUESTION);
    if (answer === "cancel") return { stop: true };
    if (answer === "no") io.stderr.write(await deps.turnPromptOff(io.cwd) ? DECLINED : NOT_SAVED);
    if (answer !== "yes") return carryOn;

    const covered = () => shellHasWtp(global, deps.fs);
    try {
        await deps.setup(global, covered);
    }
    catch (e) {
        io.stderr.write(`! Setup failed: ${(e as Error).message}\n`);
    }
    if (!(await covered())) return carryOn;
    return { stop: false, nextStep: io.platform === "win32" && !io.env.MSYSTEM ? NEXT_WINDOWS : NEXT_POSIX };
}
