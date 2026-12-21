// --import entry for npm test: installs the extension resolver before the test files load.
import { register } from "node:module";

register("./ts-resolution.hooks.mjs", import.meta.url);
