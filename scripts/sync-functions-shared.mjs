// Copies the pure iPlan matching modules from src/lib into functions/shared so the server applies
// exactly the same rules as the app. `--check` fails when the copies are out of date.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

const files = ["iplanSync.js", "guestImport.js", "guestDuplicates.js", "entityMap.js", "iplanSeatingPush.js", "hallLayout.js", "hallSketchAi.js"];
const src = path.resolve("src/lib");
const dest = path.resolve("functions/shared");
const check = process.argv.includes("--check");
const header = "// GENERATED from src/lib by scripts/sync-functions-shared.mjs — edit the source, not this copy.\n";

let stale = 0;
if (!check) mkdirSync(dest, { recursive: true });
for (const file of files) {
  const expected = header + readFileSync(path.join(src, file), "utf8");
  const target = path.join(dest, file);
  const current = existsSync(target) ? readFileSync(target, "utf8") : null;
  if (current === expected) continue;
  if (check) {
    console.error(`functions/shared/${file} is out of date with src/lib/${file}`);
    stale += 1;
  } else {
    writeFileSync(target, expected);
    console.log(`updated functions/shared/${file}`);
  }
}
const pkg = path.join(dest, "package.json");
if (!check && !existsSync(pkg)) writeFileSync(pkg, `${JSON.stringify({ type: "module" }, null, 2)}\n`);

// Also keep functions/seatingParsers.cjs in sync with iplan-extension/seating-parsers.js.
const parserSrc = path.resolve("iplan-extension/seating-parsers.js");
const parserDest = path.resolve("functions/seatingParsers.cjs");
const expectedParser =
  "// GENERATED from iplan-extension/seating-parsers.js by scripts/sync-functions-shared.mjs — edit the source, not this copy.\n" +
  readFileSync(parserSrc, "utf8");
const currentParser = existsSync(parserDest) ? readFileSync(parserDest, "utf8") : null;
if (currentParser !== expectedParser) {
  if (check) {
    console.error("functions/seatingParsers.cjs is out of date with iplan-extension/seating-parsers.js");
    stale += 1;
  } else {
    writeFileSync(parserDest, expectedParser);
    console.log("updated functions/seatingParsers.cjs");
  }
}

if (check) console.log(stale ? `${stale} shared file(s) stale` : "functions/shared is in sync");
process.exit(stale ? 1 : 0);
