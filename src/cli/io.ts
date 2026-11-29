import os from "node:os";
// The callback API: readline/promises is still experimental below Node 22.17, and engines allows 22.12.
import { createInterface } from "node:readline";
import { UserError } from "../core/errors.js";
import { copyToClipboard, type CopyResult } from "../platform/clipboard.js";

export interface Io {
  cwd: string;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  home: string;
  stdout: { write(s: string): unknown; isTTY?: boolean; columns?: number };
  stderr: { write(s: string): unknown };
  stdinIsTTY: boolean;
  confirm(question: string, opts?: AskOptions): Promise<boolean>;
  copy(text: string): Promise<CopyResult>;
  // Set after the first-run setup: its "Next:" line replaces the hints about the shell not moving.
  quietCdHint?: boolean;
}

export interface AskOptions {
    // Enter alone means yes. For prompts where yes is why the user ran the command; never for a discard.
    defaultYes?: boolean;
}

export interface AskStreams {
    input: NodeJS.ReadableStream;
    output: NodeJS.WritableStream;
    terminal?: boolean;
}

// "cancel" is Ctrl+C or a closed input. "other" is any input that is neither a yes nor a no.
export type Answer = "yes" | "no" | "other" | "cancel";

function readAnswer(answer: string, defaultYes: boolean): Answer {
    const a = answer.trim();
    if (/^y(es)?$/i.test(a) || (a === "" && defaultYes)) return "yes";
    return /^no?$/i.test(a) ? "no" : "other";
}

// Without the SIGINT listener, readline only pauses the input, the question never answers, and node
// exits with "unsettled top-level await".
export function askAnswer(question: string, streams: AskStreams, opts: AskOptions = {}): Promise<Answer> {
    const rl = createInterface({ input: streams.input, output: streams.output, terminal: streams.terminal });
    return new Promise<Answer>((resolve) => {
        let done = false;
        const finish = (answer: Answer) => {
            if (done) return;
            done = true;
            rl.close();
            resolve(answer);
        };
        rl.on("SIGINT", () => {
            streams.output.write("\n");
            finish("cancel");
        });
        rl.on("close", () => finish("cancel"));
        const hint = opts.defaultYes ? "[Y/n]" : "[y/N]";
        rl.question(`${question} ${hint} `, (answer) => finish(readAnswer(answer, Boolean(opts.defaultYes))));
    });
}

// Only a yes is a yes: Ctrl+C and a closed input mean no.
export async function askYesNo(question: string, streams: AskStreams, opts: AskOptions = {}): Promise<boolean> {
    return (await askAnswer(question, streams, opts)) === "yes";
}

export function defaultIo(): Io {
    return {
        cwd: process.cwd(),
        env: process.env,
        platform: process.platform,
        home: os.homedir(),
        stdout: process.stdout,
        stderr: process.stderr,
        stdinIsTTY: Boolean(process.stdin.isTTY),
        async confirm(question, opts) {
            if (!process.stdin.isTTY) throw new UserError("This needs confirmation. Run it in a terminal, or pass --yes.");
            return askYesNo(question, { input: process.stdin, output: process.stderr }, opts);
        },
        copy(text) {
            return copyToClipboard(text, {
                platform: process.platform,
                env: process.env,
                writeTty: process.stderr.isTTY ? (s) => {
                    process.stderr.write(s);
                } : undefined
            });
        }
    };
}
