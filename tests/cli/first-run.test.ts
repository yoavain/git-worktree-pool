import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CANCEL_EXIT, defaultFirstRunDeps, NEXT_POSIX, NEXT_WINDOWS, offerSetup, SETUP_QUESTION, type FirstRunDeps } from "../../src/cli/first-run.js";
import type { Answer } from "../../src/cli/io.js";
import { main, type Args } from "../../src/cli/main.js";
import type { FsDeps } from "../../src/platform/launchers.js";
import { MARKER, profileLine } from "../../src/platform/shell-init.js";
import { makeIo } from "../helpers/io.js";
import { makeRepo, type Fixture } from "../helpers/repo.js";

const emptyHome = () => mkdtempSync(path.join(os.tmpdir(), "wtp-first-"));

// A machine with a global worktree-pool and no wtp launcher. Add files to change that.
function machine(extra: Record<string, string> = {}) {
    const files: Record<string, string> = { "C:\\npm\\worktree-pool.cmd": "@node", "/usr/bin/worktree-pool": "#!node", ...extra };
    const fs: FsDeps = {
        isFile: (p) => p in files,
        readHead: (p) => files[p] ?? null,
        isWritableDir: () => true
    };
    return { files, fs };
}

interface Seen {
  questions: string[];
  setups: NodeJS.ProcessEnv[];
  saved: number;
}

function deps(opts: {
    answer?: Answer; fs?: FsDeps; off?: boolean; saveFails?: boolean; setup?: () => void
} = {}): FirstRunDeps & { seen: Seen } {
    const seen: Seen = { questions: [], setups: [], saved: 0 };
    return {
        seen,
        fs: opts.fs ?? machine().fs,
        ask: async (q) => {
            seen.questions.push(q);
            return opts.answer ?? "other";
        },
        promptOff: async () => opts.off ?? false,
        turnPromptOff: async () => {
            seen.saved += 1;
            return !opts.saveFails;
        },
        setup: async (io) => {
            seen.setups.push(io.env);
            opts.setup?.();
            return 0;
        }
    };
}

const winIo = (env: NodeJS.ProcessEnv = {}, cwd = os.tmpdir()) =>
    makeIo(cwd, { platform: "win32", tty: true, integration: false, home: emptyHome(), env: { PATH: "C:\\npm", ...env } });
const linuxIo = (env: NodeJS.ProcessEnv = {}, home = emptyHome()) =>
    makeIo(os.tmpdir(), { platform: "linux", tty: true, integration: false, home, env: { PATH: "/usr/bin", SHELL: "/bin/bash", ...env } });

const args = (command: string | undefined, values: Args["values"] = {}): Args => ({ command, positionals: [], values });

describe("when the first run asks", () => {
    it.each([undefined, "list", "ls", "assign", "switch"])("asks before %s", async (command) => {
        const d = deps();
        await offerSetup(args(command), winIo().io, d);
        expect(d.seen.questions).toEqual([SETUP_QUESTION]);
    });

    it.each(["doctor", "free", "delete", "path", "init", "setup", "help", "nope"])("stays quiet before %s", async (command) => {
        const d = deps();
        await offerSetup(args(command), winIo().io, d);
        expect(d.seen.questions).toEqual([]);
    });

    it("stays quiet for --json and for assign --no-cd", async () => {
        const d = deps();
        await offerSetup(args("list", { json: true }), winIo().io, d);
        await offerSetup(args("assign", { "no-cd": true }), winIo().io, d);
        expect(d.seen.questions).toEqual([]);
    });

    it("stays quiet and writes nothing without a terminal", async () => {
        const d = deps();
        const t = makeIo(os.tmpdir(), { platform: "win32", integration: false, env: { PATH: "C:\\npm" } });
        expect(await offerSetup(args("list"), t.io, d)).toEqual({ stop: false, nextStep: null });
        expect(d.seen.questions).toEqual([]);
        expect(t.err()).toBe("");
    });

    it("stays quiet when the run came through wtp", async () => {
        const d = deps();
        await offerSetup(args("list"), winIo({ WTP_CWD_FILE: "C:\\t\\cwd" }).io, d);
        expect(d.seen.questions).toEqual([]);
    });

    it("stays quiet in cmd or PowerShell when a launcher is on PATH", async () => {
        const d = deps({ fs: machine({ "C:\\npm\\wtp.cmd": "rem wtp-launcher 1" }).fs });
        await offerSetup(args("list"), winIo().io, d);
        expect(d.seen.questions).toEqual([]);
    });

    it("asks in Git Bash when a launcher exists but .bashrc has no function", async () => {
        const d = deps({ fs: machine({ "C:\\npm\\wtp.cmd": "rem wtp-launcher 3" }).fs });
        await offerSetup(args("list"), winIo({ MSYSTEM: "MINGW64" }).io, d);
        expect(d.seen.questions).toHaveLength(1);
    });

    // The tester's case: setup added the function, and this shell has not loaded it.
    it("stays quiet when the profile has the function, also in a shell that has not loaded it", async () => {
        const home = emptyHome();
        writeFileSync(path.join(home, ".bashrc"), `${MARKER}\n${profileLine("bash")}\n`);
        const d = deps();
        await offerSetup(args("list"), linuxIo({ WTP_VIA: "sh" }, home).io, d);
        expect(d.seen.questions).toEqual([]);
    });

    it("stays quiet in a shell that setup does not support", async () => {
        const d = deps();
        await offerSetup(args("list"), linuxIo({ SHELL: "/bin/tcsh" }).io, d);
        expect(d.seen.questions).toEqual([]);
    });

    it("stays quiet without a global worktree-pool, also under npx", async () => {
        const npx = "/home/me/.npm/_npx/abc/node_modules/.bin";
        const d = deps({ fs: machine({ [`${npx}/worktree-pool`]: "#!node" }).fs });
        await offerSetup(args("list"), linuxIo({ PATH: `${npx}:/bin` }).io, d);
        expect(d.seen.questions).toEqual([]);
    });

    it("stays quiet after the user said no", async () => {
        const d = deps({ off: true });
        await offerSetup(args("list"), winIo().io, d);
        expect(d.seen.questions).toEqual([]);
    });
});

describe("what the answer does", () => {
    it("runs setup on yes, and gives the Windows next step when the shell then has wtp", async () => {
        const m = machine();
        const d = deps({ answer: "yes", fs: m.fs, setup: () => {
            m.files["C:\\npm\\wtp.cmd"] = "rem wtp-launcher 3";
        } });
        expect(await offerSetup(args("list"), winIo().io, d)).toEqual({ stop: false, nextStep: NEXT_WINDOWS });
        expect(d.seen.setups).toHaveLength(1);
        expect(d.seen.saved).toBe(0);
    });

    it("gives the new-terminal next step off Windows", async () => {
        const home = emptyHome();
        const d = deps({ answer: "yes", setup: () => writeFileSync(path.join(home, ".bashrc"), `${MARKER}\n${profileLine("bash")}\n`) });
        expect(await offerSetup(args("list"), linuxIo({}, home).io, d)).toEqual({ stop: false, nextStep: NEXT_POSIX });
    });

    it("gives no next step when setup did not finish", async () => {
        const d = deps({ answer: "yes" });
        expect(await offerSetup(args("list"), winIo().io, d)).toEqual({ stop: false, nextStep: null });
        expect(d.seen.saved).toBe(0);
    });

    it("keeps going when setup throws", async () => {
        const d = deps({ answer: "yes", setup: () => {
            throw new Error("EPERM");
        } });
        const t = winIo();
        expect(await offerSetup(args("list"), t.io, d)).toEqual({ stop: false, nextStep: null });
        expect(t.err()).toContain("! Setup failed: EPERM");
    });

    it("keeps npx folders away from setup", async () => {
        const npx = "C:\\cache\\_npx\\abc\\node_modules\\.bin";
        const d = deps({ answer: "yes", fs: machine({ [`${npx}\\worktree-pool.cmd`]: "@node" }).fs });
        await offerSetup(args("list"), winIo({ PATH: `${npx};C:\\npm` }).io, d);
        expect(d.seen.setups[0]!.PATH).toBe("C:\\npm");
    });

    it("saves a clear no, and says so", async () => {
        const d = deps({ answer: "no" });
        const t = winIo();
        expect(await offerSetup(args("list"), t.io, d)).toEqual({ stop: false, nextStep: null });
        expect(d.seen.saved).toBe(1);
        expect(d.seen.setups).toEqual([]);
        expect(t.err()).toBe("OK, I won't ask again. Run \"worktree-pool setup\" any time.\n");
    });

    it("does not promise silence when the answer can't be saved", async () => {
        const t = winIo();
        await offerSetup(args("list"), t.io, deps({ answer: "no", saveFails: true }));
        expect(t.err()).not.toContain("won't ask again");
        expect(t.err()).toContain("Could not save");
    });

    it("saves nothing for any other answer", async () => {
        const d = deps({ answer: "other" });
        await offerSetup(args("list"), winIo().io, d);
        expect(d.seen.saved).toBe(0);
        expect(d.seen.setups).toEqual([]);
    });

    it("stops on cancel and saves nothing", async () => {
        const d = deps({ answer: "cancel" });
        expect(await offerSetup(args("list"), winIo().io, d)).toEqual({ stop: true });
        expect(d.seen.saved).toBe(0);
    });
});

describe("the real question", () => {
    // The question goes to stderr. With stderr redirected, the run would wait for an answer to a question nobody sees.
    it("is not asked when stderr is not a terminal", async () => {
        const saved = process.stderr.isTTY;
        process.stderr.isTTY = false;
        try {
            expect(await defaultFirstRunDeps().ask(SETUP_QUESTION)).toBe("other");
        }
        finally {
            process.stderr.isTTY = saved;
        }
    }, 2_000);
});

describe("the first run inside main", () => {
    let fx: Fixture;
    beforeAll(async () => {
        fx = await makeRepo();
    });
    afterAll(async () => {
        await fx.cleanup();
    });

    const yes = () => {
        const m = machine();
        return deps({ answer: "yes", fs: m.fs, setup: () => {
            m.files["C:\\npm\\wtp.cmd"] = "rem wtp-launcher 3";
        } });
    };

    it("does not run the command after cancel", async () => {
        const t = winIo({}, fx.root);
        expect(await main(["assign", "never"], t.io, deps({ answer: "cancel" }))).toBe(CANCEL_EXIT);
        expect(existsSync(fx.poolRoot)).toBe(false);
        expect(t.out()).toBe("");
    });

    it("ends with one next step in place of the cd hints", async () => {
        const t = winIo({}, fx.root);
        expect(await main(["assign", "feat/first"], t.io, yes())).toBe(0);
        expect(t.err().endsWith(NEXT_WINDOWS)).toBe(true);
        expect(t.err()).not.toContain("! ");
    });

    it("keeps the command's exit code and still gives the next step", async () => {
        const t = winIo({}, fx.root);
        expect(await main(["switch", "9"], t.io, yes())).toBe(1);
        expect(t.err()).toContain("There is no slot 9");
        expect(t.err().endsWith(NEXT_WINDOWS)).toBe(true);
    });

    it("keeps today's hint after a no", async () => {
        const t = winIo({}, fx.root);
        await main(["switch", "0"], t.io, deps({ answer: "no" }));
        expect(t.err()).toContain("! ");
        expect(t.err()).not.toContain("Next:");
    });
});
