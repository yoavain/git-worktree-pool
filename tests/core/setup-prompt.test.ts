import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetSetupPrompt, setupPromptOff, turnSetupPromptOff } from "../../src/core/config.js";
import { tryGit } from "../../src/core/git.js";

// GIT_CONFIG_GLOBAL and HOME both point at a temp folder, so these tests never touch the real global config.
describe("wtp.setupPrompt", () => {
    const saved = { global: process.env.GIT_CONFIG_GLOBAL, home: process.env.HOME };
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(os.tmpdir(), "wtp-gitconfig-"));
        writeFileSync(path.join(dir, ".gitconfig"), "");
        process.env.GIT_CONFIG_GLOBAL = path.join(dir, ".gitconfig");
        process.env.HOME = dir;
    });

    afterEach(() => {
        for (const [key, value] of [["GIT_CONFIG_GLOBAL", saved.global], ["HOME", saved.home]] as const) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    it("is on until turned off, and on again after a reset", async () => {
        expect(await setupPromptOff(dir)).toBe(false);
        expect(await turnSetupPromptOff(dir)).toBe(true);
        expect(await setupPromptOff(dir)).toBe(true);
        expect((await tryGit(["config", "--global", "--get", "wtp.setupPrompt"], dir)).stdout.trim()).toBe("false");
        await resetSetupPrompt(dir);
        expect(await setupPromptOff(dir)).toBe(false);
        await resetSetupPrompt(dir);
    });
});
