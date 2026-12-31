import process from "node:process";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const vault = process.env.VAULT_PATH;
if (!vault) throw new Error("Set VAULT_PATH to an existing Obsidian vault");
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const target = join(vault, ".obsidian", "plugins", manifest.id);
const installed = JSON.parse(readFileSync(join(target, "manifest.json"), "utf8"));
if (installed.id !== manifest.id) throw new Error("Unexpected plugin directory");
for (const file of ["styles.css", "manifest.json", "main.js"]) {
	const path = join(target, file);
	if (!readFileSync(file).equals(readFileSync(path))) copyFileSync(file, path);
}
