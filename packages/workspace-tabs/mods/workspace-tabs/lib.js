// The tab bar's settings: data/workspace-tabs/settings.json, its "tabs" object (see tabs.js).
import { appHome, readTextFile } from "herdr";

export const json = async (f) => { try { return JSON.parse((await readTextFile(f)) ?? "null") ?? {}; } catch { return {}; } };
export const settings = () => json(`${appHome()}/data/workspace-tabs/settings.json`);
