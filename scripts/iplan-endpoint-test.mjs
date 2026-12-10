// Emulator-only check of iplanExtensionSync: newer data is stored, older data never replaces it.
import { createHash } from "node:crypto";

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run inside firebase emulators:exec only.");
const project = process.env.GCLOUD_PROJECT;
const { initializeApp } = await import("firebase-admin/app");
const { getFirestore } = await import("firebase-admin/firestore");
const db = getFirestore(initializeApp({ projectId: project }));

const weddingId = `w-${Date.now()}`;
const token = "emulator-token-123";
const wedding = db.collection("envs").doc("test").collection("weddings").doc(weddingId);
await wedding.set({ id: weddingId, ownerId: "x" });
await wedding.collection("iplan").doc("auth").set({ tokenHash: createHash("sha256").update(token).digest("hex") });

const url = `http://127.0.0.1:5001/${project}/europe-west1/iplanExtensionSync`;
const post = async (body) => {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ env: "test", weddingId, ...body }) });
  return { status: res.status, json: await res.json() };
};
const row = (rsvp) => [{ name: "אורח", phone: "0501234567", invited: 1, rsvp, attendingCount: rsvp === "confirmed" ? 1 : 0, hasResponse: true }];
let failed = 0;
const check = (label, ok) => { console.log(`${ok ? "PASS" : "FAIL"} ${label}`); if (!ok) failed += 1; };

check("wrong token is rejected with 403", (await post({ token: "nope", rows: row("confirmed") })).status === 403);
const now = new Date().toISOString();
const first = await post({ token, rows: row("confirmed"), capturedAt: now, deviceLabel: "מחשב A" });
check("fresh upload stored", first.status === 200 && first.json.ok && !first.json.stale);
const older = await post({ token, rows: row("declined"), capturedAt: new Date(Date.now() - 3_600_000).toISOString(), deviceLabel: "מחשב B" });
check("older upload reported stale", older.status === 200 && older.json.stale === true);
let snap = await wedding.collection("iplan").doc("snapshot").get();
check("older upload did not replace newer data", snap.get("rows")[0].rsvp === "confirmed" && snap.get("deviceLabel") === "מחשב A");
const newer = await post({ token, rows: row("declined"), capturedAt: new Date().toISOString(), deviceLabel: "מחשב B" });
snap = await wedding.collection("iplan").doc("snapshot").get();
check("newer upload replaces", !newer.json.stale && snap.get("rows")[0].rsvp === "declined" && snap.get("deviceLabel") === "מחשב B");
const legacy = await post({ token, rows: row("confirmed") });
check("old extension without capturedAt still works", legacy.status === 200 && legacy.json.ok);
await post({ token, rows: row("confirmed"), capturedAt: new Date().toISOString(), iplanSession: "sess%3Dvalue--abc" });
const session = await wedding.collection("iplan").doc("serverSession").get();
check("iPlan session stored for the server", session.get("cookie") === "sess%3Dvalue--abc" && session.get("expired") === false);
await wedding.collection("iplan").doc("snapshot").set({ serverSync: { ok: true } }, { merge: true });
await post({ token, rows: row("declined"), capturedAt: new Date().toISOString() });
check("extension upload keeps the server status", (await wedding.collection("iplan").doc("snapshot").get()).get("serverSync")?.ok === true);
await post({ token, rows: row("confirmed"), capturedAt: new Date().toISOString(), iplanSession: "bad cookie;injected" });
check("malformed session ignored", (await wedding.collection("iplan").doc("serverSession").get()).get("cookie") === "sess%3Dvalue--abc");
process.exit(failed ? 1 : 0);
