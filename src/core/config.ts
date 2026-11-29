import { tryGit } from "./git.js";

export interface WtpConfig {
  base: string;
  remote: string;
}

async function get(root: string, key: string, fallback: string): Promise<string> {
    const r = await tryGit(["config", "--get", key], root);
    const value = r.ok ? r.stdout.trim() : "";
    return value || fallback;
}

// The first-run offer of setup. The global git config holds the answer, so one no counts in every repo.
const PROMPT_KEY = "wtp.setupPrompt";

export async function setupPromptOff(cwd: string): Promise<boolean> {
    const r = await tryGit(["config", "--global", "--type=bool", "--get", PROMPT_KEY], cwd);
    return r.ok && r.stdout.trim() === "false";
}

export async function turnSetupPromptOff(cwd: string): Promise<boolean> {
    return (await tryGit(["config", "--global", PROMPT_KEY, "false"], cwd)).ok;
}

export async function resetSetupPrompt(cwd: string): Promise<void> {
    await tryGit(["config", "--global", "--unset-all", PROMPT_KEY], cwd);
}

export async function readConfig(root: string): Promise<WtpConfig> {
    const [base, remote] = await Promise.all([
        get(root, "wtp.base", "main"),
        get(root, "wtp.remote", "origin")
    ]);
    return { base, remote };
}
