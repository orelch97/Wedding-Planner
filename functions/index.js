/* =============================================================================
 *  functions/index.js — הפעולות שדורשות הרשאות אדמין
 * -----------------------------------------------------------------------------
 *  כל השאר באפליקציה עובד ישירות מול Firestore מהדפדפן. הפעולות כאן לא
 *  יכולות לעבוד כך, ולא מטעמי נוחות:
 *
 *    addPartner    — יוצרת חשבון למשתמש *אחר*. ה-SDK בדפדפן לא מסוגל.
 *    acceptInvite  — המוזמן חייב ליצור לעצמו מסמך חברות, וכללי האבטחה
 *                    מתירים זאת לבעלים בלבד. אחרת כל אחד היה מצרף את עצמו
 *                    לכל חתונה שירצה.
 *    syncMyClaims  — כותבת custom claims, פעולה שאפשרית רק בצד השרת.
 *
 *  ⚠ שליחת המיילים אינה כאן בכוונה. Firebase Auth שולח בעצמו את מייל
 *    קביעת הסיסמה, ו-sendPasswordResetEmail ניתן לקריאה מהלקוח גם עבור
 *    כתובת של מישהו אחר. זה חוסך SMTP, סודות, ותלות נוספת.
 *    התאמת הנוסח: Console → Authentication → Templates.
 *
 *  ⚠ onCall מאמת את הזהות לבד (request.auth), אבל **אינו** מאמת הרשאות.
 *    כל פונקציה כאן בודקת בעלות במפורש מול Firestore.
 * ========================================================================== */

const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const { downloadIplanRows, planAutoChanges } = require("./iplanServerSync.js");
const { syncWeddingSeatingToIplan } = require("./iplanSeatingServerSync.js");
const { analyzeSketchWithGemini } = require("./hallSketchAi.js");

const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { randomBytes, randomUUID, createHash } = require("node:crypto");
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require("@simplewebauthn/server");

const emulatorMode = Boolean(
  process.env.STORAGE_EMULATOR_HOST ||
  process.env.FIREBASE_STORAGE_EMULATOR_HOST ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  process.env.FIRESTORE_EMULATOR_HOST
);
if (emulatorMode && process.env.GCLOUD_PROJECT !== "demo-wedding-planner-e2e") {
  throw new Error("E2E safety stop: Firebase emulators require project demo-wedding-planner-e2e.");
}
const storageBucket = emulatorMode
  ? "demo-wedding-planner-e2e.appspot.com"
  : "wedding-planner-c3d62.firebasestorage.app";
initializeApp({ storageBucket });
const db = getFirestore();
const auth = getAuth();
const storage = getStorage();

//  חייב להתאים ל-getFunctions(app, "europe-west1") ב-src/lib/firebase.js,
//  אחרת הקריאה מהלקוח מגיעה ל-404.
const REGION = "europe-west1";
// Keep this value synchronized with ADMIN_EMAIL in src/lib/adminConfig.js.
// Client-side navigation is only a convenience; this server check is the security boundary.
const ADMIN_EMAIL = "orelch97@gmail.com";

const envRoot = (env) => db.collection("envs").doc(env);
const weddingRef = (env, id) => envRoot(env).collection("weddings").doc(id);

/*  'test' ולא 'prod' כברירת מחדל: פרמטר חסר או שגוי צריך להוביל לנתוני
    בדיקה, לא לעריכת חתונות אמיתיות.  */
const envOf = (data) => (data && data.env === "prod" ? "prod" : "test");

const hashToken = (token) => createHash("sha256").update(token).digest("hex");
const ALL_SCOPES = ["guests", "vendors", "finance", "checklist"];

function normalizeScopes(scopes) {
  if (Array.isArray(scopes) && scopes.includes("all")) return ["all"];
  const clean = Array.isArray(scopes)
    ? [...new Set(scopes.filter((scope) => ALL_SCOPES.includes(scope)))]
    : [];
  return clean.length ? clean : ["all"];
}

function hasScope(scopes, scope) {
  return !Array.isArray(scopes)
    || scopes.length === 0
    || scopes.includes("all")
    || scopes.includes(scope);
}

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

function normalizeEmail(value) {
  const trimmed = String(value == null ? "" : value).trim();
  if (!trimmed || trimmed.length > 254 || !EMAIL_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function requireAuth(request) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "צריך להיות מחובר.");
  }
  return request.auth.uid;
}

/** מוודא שהפונה הוא בעל החתונה. הבדיקה מפורשת — onCall לא בודק הרשאות. */
async function requireOwner(env, weddingId, uid) {
  const snap = await weddingRef(env, weddingId).get();
  if (!snap.exists) throw new HttpsError("not-found", "החתונה לא נמצאה.");
  if (snap.data().ownerId !== uid) {
    throw new HttpsError("permission-denied", "רק בעל החתונה רשאי לבצע פעולה זו.");
  }
  return snap.data();
}

/* =============================================================================
 *  הרשאות הקבצים — custom claims
 * -----------------------------------------------------------------------------
 *  כללי ה-Storage אינם יכולים לקרוא את מסמך החברות: firestore.get() בתוך
 *  storage.rules מוחזר כ-403 בפרויקט הזה (נבדק אמפירית — אותה העלאה עוברת
 *  ברגע שהתנאי מוסר). לכן מפת הרשאות קומפקטית לפי חתונה נשמרת כ-claim;
 *  היא כוללת חברות, scope ספקים ובעלות, בלי קריאה חוצת-שירות.
 *
 *  ⚠ הטוקן מתרענן אחת לשעה. הוספת גישה נכנסת לתוקף מיד בכניסה מחדש;
 *    *הסרת* גישה עלולה להימשך עד שעה במכשיר שכבר פתוח.
 * ========================================================================== */

async function refreshWeddingClaims(env, userId) {
  //  מקור האמת הוא מסמכי החברות; weddingIds הוא רק רמז לצד הלקוח.
  const u = await envRoot(env).collection("users").doc(userId).get();
  const hinted = u.exists && Array.isArray(u.data().weddingIds) ? u.data().weddingIds : [];

  const permissions = {};
  for (const wid of hinted) {
    const [wedding, membership] = await Promise.all([
      weddingRef(env, wid).get(),
      weddingRef(env, wid).collection("members").doc(userId).get(),
    ]);
    if (!membership.exists || !wedding.exists) continue;
    const member = membership.data();
    const isOwner = wedding.get("ownerId") === userId;
    permissions[wid] = isOwner
      ? "owner"
      : hasScope(member.scopes, "vendors")
        ? (["owner", "editor"].includes(member.role) ? "vendor_write" : "vendor_read")
        : "member";
  }

  const user = await auth.getUser(userId);
  const claims = Object.assign({}, user.customClaims || {});
  for (const targetEnv of ["test", "prod"]) {
    for (const prefix of ["w", "vr", "vw", "wo"]) delete claims[`${prefix}_${targetEnv}`];
  }
  claims[`p_${env}`] = permissions;
  await auth.setCustomUserClaims(userId, claims);
  return Object.keys(permissions);
}

/** נקראת מהלקוח אחרי כניסה, כדי לוודא שה-claim מעודכן. */
exports.syncMyClaims = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  return { weddingIds: await refreshWeddingClaims(env, uid) };
});

/** מחזיר את כל החתונות שבהן הפונה חבר. מקור האמת הוא members, לא user.weddingIds. */
exports.listMyWeddings = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const candidates = await envRoot(env).collection("weddings").get();
  const weddings = await Promise.all(
    candidates.docs.map(async (wedding) => {
      const membership = await wedding.ref.collection("members").doc(uid).get();
      if (!membership.exists) return null;
      const member = membership.data();
      return {
        id: wedding.id,
        name: wedding.get("name") || "",
        weddingDate: wedding.get("weddingDate") || null,
        partnerA: wedding.get("partnerA") || "",
        partnerB: wedding.get("partnerB") || "",
        ownerId: wedding.get("ownerId") || "",
        role: member.role || "viewer",
        scopes: Array.isArray(member.scopes) && member.scopes.length ? member.scopes : ["all"],
      };
    })
  );
  return { weddings: weddings.filter(Boolean) };
});

/** Completes owner records after Auth creation; safe to retry after a partial client failure. */
exports.ensureMyWedding = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const email = String(request.auth.token.email || "");
  const weddingId = randomBytes(16).toString("hex");
  const userDoc = envRoot(env).collection("users").doc(uid);
  const weddingDoc = weddingRef(env, weddingId);
  const memberDoc = weddingDoc.collection("members").doc(uid);

  const result = await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userDoc);
    const currentIds = userSnap.exists && Array.isArray(userSnap.get("weddingIds"))
      ? userSnap.get("weddingIds")
      : [];
    for (const currentId of currentIds) {
      const weddingRefForUser = weddingRef(env, currentId);
      const [wedding, membership] = await Promise.all([
        tx.get(weddingRefForUser),
        tx.get(weddingRefForUser.collection("members").doc(uid)),
      ]);
      if (wedding.exists && membership.exists) return { weddingId: currentId, created: false };
    }

    const requestedDate = String((request.data && request.data.weddingDate) || "");
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : null;
    tx.set(weddingDoc, {
      id: weddingId,
      name: "החתונה שלי",
      weddingDate: validDate,
      partnerA: "",
      partnerB: "",
      ownerId: uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(memberDoc, {
      userId: uid,
      email,
      ownerId: uid,
      role: "owner",
      scopes: ["all"],
      createdAt: FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp(),
    });
    tx.set(userDoc, {
      id: uid,
      email,
      emailLower: email.toLowerCase(),
      weddingIds: [weddingId],
      setupComplete: true,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { weddingId, created: true };
  });

  await refreshWeddingClaims(env, uid);
  return result;
});

exports.createWedding = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const data = request.data || {};
  const id = randomBytes(16).toString("hex");
  const name = String(data.name || "החתונה שלי").trim().slice(0, 100) || "החתונה שלי";
  const requestedDate = String(data.weddingDate || "");
  const weddingDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : null;
  const email = String(request.auth.token.email || "");
  const weddingDoc = weddingRef(env, id);
  const userDoc = envRoot(env).collection("users").doc(uid);

  await db.runTransaction(async (tx) => {
    tx.set(weddingDoc, {
      id,
      name,
      weddingDate,
      partnerA: "",
      partnerB: "",
      ownerId: uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(weddingDoc.collection("members").doc(uid), {
      userId: uid,
      email,
      ownerId: uid,
      role: "owner",
      scopes: ["all"],
      createdAt: FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp(),
    });
    tx.set(userDoc, {
      id: uid,
      email,
      emailLower: email.toLowerCase(),
      weddingIds: FieldValue.arrayUnion(id),
    }, { merge: true });
  });

  await refreshWeddingClaims(env, uid);
  return { id, name, weddingDate, role: "owner", scopes: ["all"] };
});

exports.migrateVendorIds = onCall({ region: REGION, timeoutSeconds: 120 }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const weddingId = String((request.data && request.data.weddingId) || "");
  if (!weddingId) throw new HttpsError("invalid-argument", "חסר מזהה חתונה.");
  await requireOwner(env, weddingId, uid);

  const root = weddingRef(env, weddingId);
  const migrationRef = envRoot(env).collection("migrations").doc(`vendor-ids-${weddingId}`);
  const lockId = randomUUID();
  const acquired = await db.runTransaction(async (tx) => {
    const state = await tx.get(migrationRef);
    if (state.get("complete") === true) return false;
    if (state.get("lockId") && Number(state.get("lockUntil")) > Date.now()) {
      throw new HttpsError("unavailable", "vendor_id_migration_in_progress");
    }
    tx.set(migrationRef, {
      lockId,
      lockUntil: Date.now() + 150_000,
      startedAt: FieldValue.serverTimestamp(),
      complete: false,
    }, { merge: true });
    return true;
  });
  if (!acquired) return { migrated: false, complete: true };

  try {
    const vendorSnapshot = await root.collection("vendors").get();
    const legacyToUuid = new Map();
    const vendorWrites = [];
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    for (const vendorDoc of vendorSnapshot.docs) {
      const old = vendorDoc.data();
      if (old.migratedTo) {
        legacyToUuid.set(vendorDoc.id, String(old.migratedTo));
        if (old.legacyId != null) legacyToUuid.set(String(old.legacyId), String(old.migratedTo));
        continue;
      }
      if (uuidPattern.test(vendorDoc.id) && uuidPattern.test(String(old.id || ""))) {
        if (old.legacyId != null) legacyToUuid.set(String(old.legacyId), vendorDoc.id);
        continue;
      }

      const newId = randomUUID();
      legacyToUuid.set(vendorDoc.id, newId);
      vendorWrites.push({
        legacyRef: vendorDoc.ref,
        uuidRef: root.collection("vendors").doc(newId),
        old,
        legacyId: vendorDoc.id,
        newId,
      });
    }

    for (let start = 0; start < vendorWrites.length; start += 200) {
      const batch = db.batch();
      for (const entry of vendorWrites.slice(start, start + 200)) {
        batch.create(entry.uuidRef, {
          ...entry.old,
          id: entry.newId,
          legacyId: entry.legacyId,
          revision: Number(entry.old.revision) || 1,
          updatedAt: FieldValue.serverTimestamp(),
        });
        batch.set(entry.legacyRef, {
          migratedTo: entry.newId,
          deletedAt: entry.old.deletedAt || FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      await batch.commit();
    }

    for (const collectionName of ["budget", "files"]) {
      const snapshot = await root.collection(collectionName).get();
      const updates = snapshot.docs.flatMap((record) => {
        const current = record.get("vendorId");
        if (current == null) return [];
        const mapped = legacyToUuid.get(String(current));
        const currentIsUuid = typeof current === "string"
          && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(current);
        if (!mapped && currentIsUuid) return [];
        return [{ ref: record.ref, mapped: mapped || null, revision: Number(record.get("revision")) || 0 }];
      });
      for (let start = 0; start < updates.length; start += 450) {
        const batch = db.batch();
        for (const update of updates.slice(start, start + 450)) {
          const patch = { vendorId: update.mapped, updatedAt: FieldValue.serverTimestamp() };
          if (collectionName === "budget") patch.revision = update.revision + 1;
          batch.update(update.ref, patch);
        }
        await batch.commit();
      }
    }

    await migrationRef.set({ complete: true, lockId: FieldValue.delete(), lockUntil: FieldValue.delete(), completedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { migrated: vendorWrites.length, complete: true };
  } catch (err) {
    await migrationRef.set({ lockId: FieldValue.delete(), lockUntil: FieldValue.delete() }, { merge: true });
    throw err;
  }
});

exports.updateWeddingMember = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const data = request.data || {};
  const weddingId = String(data.weddingId || "");
  const memberId = String(data.userId || "");
  const role = data.role;
  const scopes = normalizeScopes(data.scopes);
  if (!weddingId || !memberId) throw new HttpsError("invalid-argument", "חסרים פרטי חבר.");
  if (!["editor", "viewer"].includes(role)) throw new HttpsError("invalid-argument", "תפקיד לא חוקי.");
  const wedding = await requireOwner(env, weddingId, uid);
  const memberRef = weddingRef(env, weddingId).collection("members").doc(memberId);
  const snapshot = await memberRef.get();
  if (!snapshot.exists || memberId === wedding.ownerId || snapshot.get("role") === "owner") {
    throw new HttpsError("failed-precondition", "לא ניתן לשנות את בעלות החתונה.");
  }
  await memberRef.update({ role, scopes, updatedAt: FieldValue.serverTimestamp() });
  await refreshWeddingClaims(env, memberId);
  await auth.revokeRefreshTokens(memberId);
  return { ok: true };
});

exports.removeWeddingMember = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const weddingId = String((request.data && request.data.weddingId) || "");
  const memberId = String((request.data && request.data.userId) || "");
  if (!weddingId || !memberId) throw new HttpsError("invalid-argument", "חסרים פרטי חבר.");

  const wedding = await weddingRef(env, weddingId).get();
  if (!wedding.exists) throw new HttpsError("not-found", "החתונה לא נמצאה.");
  if (wedding.get("ownerId") !== uid && memberId !== uid) {
    throw new HttpsError("permission-denied", "אין הרשאה להסיר חבר זה.");
  }

  const root = weddingRef(env, weddingId);
  const memberRef = root.collection("members").doc(memberId);
  const userDoc = envRoot(env).collection("users").doc(memberId);
  await db.runTransaction(async (tx) => {
    const membership = await tx.get(memberRef);
    if (!membership.exists) return;
    if (memberId === wedding.get("ownerId") || membership.get("role") === "owner") {
      throw new HttpsError("failed-precondition", "לא ניתן להסיר את בעל החתונה.");
    }
    tx.delete(memberRef);
    tx.set(userDoc, { weddingIds: FieldValue.arrayRemove(weddingId) }, { merge: true });
  });

  await refreshWeddingClaims(env, memberId);
  await auth.revokeRefreshTokens(memberId);
  return { ok: true };
});

exports.getAdminStats = onCall({ region: REGION }, async (request) => {
  requireAdmin(request);

  const weddings = await envRoot("prod").collection("weddings").get();
  const cutoff = Date.now() - 10 * 60 * 1000;
  const active = new Set();

  //  מעבר על החתונות ולא collectionGroup: שאילתה חוצת-אוספים על
  //  members.lastSeenAt דורשת אינדקס חריג שצריך לתחזק בנפרד, ומספר
  //  החתונות כאן קטן מכדי להצדיק אותו.
  await Promise.all(
    weddings.docs.map(async (wedding) => {
      const members = await wedding.ref.collection("members").get();
      for (const member of members.docs) {
        const seen = member.get("lastSeenAt");
        if (seen && typeof seen.toMillis === "function" && seen.toMillis() > cutoff) {
          active.add(member.id);
        }
      }
    })
  );

  return { weddings: weddings.size, activeUsers: active.size };
});

function requireAdmin(request) {
  requireAuth(request);
  const email = String(request.auth.token.email || "").trim().toLowerCase();
  if (email !== ADMIN_EMAIL.toLowerCase() || request.auth.token.email_verified !== true) {
    throw new HttpsError("permission-denied", "אין הרשאה.");
  }
}

exports.getAdminActivity = onCall({ region: REGION, timeoutSeconds: 60 }, async (request) => {
  requireAdmin(request);
  try {
    const weddings = await envRoot("prod").collection("weddings").get();
    const snapshots = await Promise.all(
      weddings.docs.map((wedding) => wedding.ref.collection("members").get())
    );
    const rows = [];
    snapshots.forEach((members, index) => {
      const wedding = weddings.docs[index];
      for (const member of members.docs) {
        const lastSeen = member.get("lastSeenAt");
        rows.push({
          email: String(member.get("email") || ""),
          weddingId: wedding.id,
          weddingName: String(wedding.get("name") || ""),
          lastSeenAt: lastSeen && typeof lastSeen.toDate === "function"
            ? lastSeen.toDate().toISOString()
            : null,
        });
      }
    });
    rows.sort((a, b) => (Date.parse(b.lastSeenAt || "") || 0) - (Date.parse(a.lastSeenAt || "") || 0));
    return { rows: rows.slice(0, 500), truncated: rows.length > 500 };
  } catch (error) {
    console.error("Admin activity query failed:", error);
    throw new HttpsError("internal", "לא ניתן לטעון פעילות משתמשים.");
  }
});

/* =============================================================================
 *  deleteWedding — מחיקה לצמיתות של חתונה
 * -----------------------------------------------------------------------------
 *  הפעולה נשארת בצד השרת: מחיקת שורש Firestore לא מוחקת תת-אוספים, והדפדפן
 *  גם אינו רשאי למחוק חתונה לפי הכללים. שם החתונה משמש אישור מפורש נוסף
 *  מעבר לחלון האזהרה ב-UI, כדי שלא תוכל להיקרא בטעות ממסך אחר.
 * ========================================================================== */

exports.deleteWedding = onCall({ region: REGION, timeoutSeconds: 120 }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const weddingId = String((request.data && request.data.weddingId) || "");
  const confirmationName = String((request.data && request.data.confirmationName) || "").trim();
  if (!weddingId) throw new HttpsError("invalid-argument", "חסר מזהה חתונה.");

  const wedding = await requireOwner(env, weddingId, uid);
  const weddingName = String(wedding.name || "החתונה שלי").trim();
  if (confirmationName !== weddingName) {
    throw new HttpsError("failed-precondition", "שם החתונה אינו תואם לאישור המחיקה.");
  }

  const root = weddingRef(env, weddingId);
  const [members, files, legacySettings, ownerSettings] = await Promise.all([
    root.collection("members").get(),
    root.collection("files").limit(1).get(),
    root.collection("settings").doc("main").get(),
    root.collection("settings").doc("owner").get(),
  ]);
  const memberIds = members.docs.map((member) => member.id);
  const invites = await envRoot(env).collection("invites").where("weddingId", "==", weddingId).get();
  const hasStorageAssets = !files.empty
    || Boolean(legacySettings.get("countdownBackgroundUrl"))
    || Boolean(ownerSettings.get("countdownBackgroundUrl"));

  //  ההזמנות חיות מחוץ לתת-העץ של החתונה, ולכן הן נמחקות בנפרד.
  for (let start = 0; start < invites.docs.length; start += 450) {
    const batch = db.batch();
    for (const invite of invites.docs.slice(start, start + 450)) batch.delete(invite.ref);
    await batch.commit();
  }

  //  מנקים לכל חבר את רמז החתונה ואת claim ה-Storage, לפני מחיקת החברות.
  for (const memberId of memberIds) {
    await envRoot(env).collection("users").doc(memberId).set(
      { weddingIds: FieldValue.arrayRemove(weddingId) },
      { merge: true }
    );
  }

  //  מוחקים את הקבצים קודם. כשל באחסון חייב להשאיר את החתונה שלמה כדי
  //  שלא ייווצר מצב שבו הנתונים נעלמו אבל קבצים פרטיים נותרו בבאקט.
  if (hasStorageAssets) {
    await storage.bucket().deleteFiles({ prefix: `${env}/weddings/${weddingId}/` });
  }
  await db.recursiveDelete(root);

  await Promise.all(memberIds.map((memberId) => refreshWeddingClaims(env, memberId)));
  return { ok: true };
});

/* =============================================================================
 *  Passkeys — כניסה עם Face ID / טביעת אצבע
 * -----------------------------------------------------------------------------
 *  WebAuthn מחליף סיסמה במפתח שנוצר במכשיר ולא עוזב אותו. הביומטריה עצמה
 *  לעולם לא מגיעה לשרת — היא רק פותחת את המפתח הפרטי מקומית, והשרת מאמת
 *  חתימה מול המפתח הציבורי ששמור אצלו.
 *
 *  ⚠ המפתח נצמד ל-RP ID, שהוא הדומיין. מפתח שנרשם ב-localhost לא יעבוד
 *    בייצור ולהפך — זו התנהגות מוגדרת של התקן, לא באג.
 *
 *  ⚠ האתגר חייב להישמר בצד השרת ולהיבדק פעם אחת בלבד. בלי זה אפשר
 *    להקליט חתימה ולשחזר אותה (replay).
 * ========================================================================== */

//  הדומיינים שמהם מותר להירשם ולהיכנס. כל מקור אחר נדחה, אחרת אתר זר
//  יכול לבקש חתימה עבור המשתמשים שלנו.
const RP_NAME = "תכנון החתונה שלי";
const ALLOWED_ORIGINS = {
  "https://wedding-planner-web.onrender.com": "wedding-planner-web.onrender.com",
  "https://wedding-planner-vixy.onrender.com": "wedding-planner-vixy.onrender.com",
  "http://localhost:4173": "localhost",
  "http://localhost:5173": "localhost",
  "http://localhost:5174": "localhost",
  "http://localhost:5175": "localhost",
  "http://localhost:5176": "localhost",
  "http://localhost:5177": "localhost",
};

function resolveRp(origin) {
  const rpID = ALLOWED_ORIGINS[String(origin || "")];
  if (!rpID) throw new HttpsError("permission-denied", "מקור לא מורשה.");
  return { rpID, origin };
}

const passkeyCol = (env) => envRoot(env).collection("passkeys");
const challengeCol = (env) => envRoot(env).collection("webauthnChallenges");

const CHALLENGE_TTL_MS = 5 * 60_000;

async function putChallenge(env, key, challenge) {
  await challengeCol(env).doc(key).set({
    challenge,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });
}

/** שולף אתגר ומוחק אותו מיד — שימוש חד-פעמי בלבד. */
async function takeChallenge(env, key) {
  const ref = challengeCol(env).doc(key);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("failed-precondition", "האתגר פג. נסו שוב.");
  await ref.delete();
  const data = snap.data();
  if (!data.expiresAt || data.expiresAt < Date.now()) {
    throw new HttpsError("failed-precondition", "האתגר פג. נסו שוב.");
  }
  return data.challenge;
}

exports.passkeyRegisterOptions = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const { rpID } = resolveRp(request.data && request.data.origin);

  const user = await auth.getUser(uid);
  const existing = await passkeyCol(env).where("userId", "==", uid).get();

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userID: Buffer.from(uid, "utf8"),
    userName: user.email || uid,
    userDisplayName: user.email || uid,
    attestationType: "none",
    //  מונע רישום כפול של אותו מכשיר.
    excludeCredentials: existing.docs.map((d) => ({ id: d.id })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });

  await putChallenge(env, `reg_${uid}`, options.challenge);
  return options;
});

exports.passkeyRegisterVerify = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const { rpID, origin } = resolveRp(request.data && request.data.origin);
  const expectedChallenge = await takeChallenge(env, `reg_${uid}`);

  const verification = await verifyRegistrationResponse({
    response: request.data.credential,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw new HttpsError("invalid-argument", "אימות המכשיר נכשל.");
  }

  const { credential } = verification.registrationInfo;
  const user = await auth.getUser(uid);

  await passkeyCol(env).doc(credential.id).set({
    userId: uid,
    emailLower: String(user.email || "").toLowerCase(),
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter || 0,
    transports: credential.transports || [],
    label: String((request.data && request.data.label) || "המכשיר שלי").slice(0, 60),
    createdAt: FieldValue.serverTimestamp(),
    lastUsedAt: null,
  });

  return { ok: true, credentialId: credential.id };
});

/*  minInstances: 1 — הפונקציה היחידה שיושבת על המסלול הקריטי של חוויית
    המשתמש. היא נקראת לפני שיש זהות, ולכן אי אפשר להקדים אותה בשום דרך
    אחרת, וקר-סטארט של דקה ראשונה גרם ללחיצה על "כניסה מהירה" להיראות
    תקועה. מופע חם אחד מבטל את ההמתנה הזו לגמרי. שאר הפונקציות נקראות
    כשהמשתמש כבר בפנים ועומס ההמתנה שם נסבל, ולכן הן נשארות ב-0.  */
exports.passkeyLoginOptions = onCall({ region: REGION, minInstances: 1 }, async (request) => {
  const env = envOf(request.data);
  const { rpID } = resolveRp(request.data && request.data.origin);
  const email = normalizeEmail(request.data && request.data.email);

  //  בלי מייל נשענים על discoverable credentials: המכשיר עצמו מציע את
  //  החשבונות ששמורים בו, וזו החוויה של "להצמיד אצבע ולהיכנס".
  let allowCredentials;
  if (email) {
    const snap = await passkeyCol(env).where("emailLower", "==", email).get();
    allowCredentials = snap.docs.map((d) => ({
      id: d.id,
      transports: d.get("transports") || undefined,
    }));
  }

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    ...(allowCredentials && allowCredentials.length ? { allowCredentials } : {}),
  });

  //  מפתח האתגר אינו יכול להישען על זהות (עוד אין), ולכן הוא מוחזר ללקוח
  //  ומוחזר בבקשת האימות. הוא אקראי, חד-פעמי ובעל תוקף קצר.
  const key = `auth_${randomBytes(16).toString("hex")}`;
  await putChallenge(env, key, options.challenge);
  return { options, challengeKey: key };
});

exports.passkeyLoginVerify = onCall({ region: REGION }, async (request) => {
  const env = envOf(request.data);
  const { rpID, origin } = resolveRp(request.data && request.data.origin);
  const key = String((request.data && request.data.challengeKey) || "");
  if (!key.startsWith("auth_")) throw new HttpsError("invalid-argument", "בקשה לא תקינה.");

  const expectedChallenge = await takeChallenge(env, key);
  const credentialId = String(request.data.credential && request.data.credential.id);
  const snap = await passkeyCol(env).doc(credentialId).get();
  if (!snap.exists) throw new HttpsError("not-found", "המכשיר אינו רשום.");

  const stored = snap.data();
  const verification = await verifyAuthenticationResponse({
    response: request.data.credential,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: {
      id: credentialId,
      publicKey: Buffer.from(stored.publicKey, "base64url"),
      counter: stored.counter || 0,
      transports: stored.transports || undefined,
    },
  });

  if (!verification.verified) {
    throw new HttpsError("permission-denied", "האימות נכשל.");
  }

  //  מונה עולה מגלה שכפול של מפתח. שמירה שלו היא חלק מהתקן.
  await snap.ref.update({
    counter: verification.authenticationInfo.newCounter,
    lastUsedAt: FieldValue.serverTimestamp(),
  });

  return { token: await auth.createCustomToken(stored.userId) };
});

exports.passkeyList = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const snap = await passkeyCol(env).where("userId", "==", uid).get();
  return {
    passkeys: snap.docs.map((d) => ({
      id: d.id,
      label: d.get("label") || "",
      createdAt: d.get("createdAt") ? d.get("createdAt").toDate().toISOString() : null,
      lastUsedAt: d.get("lastUsedAt") ? d.get("lastUsedAt").toDate().toISOString() : null,
    })),
  };
});

exports.passkeyDelete = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const id = String((request.data && request.data.credentialId) || "");
  const ref = passkeyCol(env).doc(id);
  const snap = await ref.get();
  //  מחיקה רק של מפתח ששייך לפונה. בלי הבדיקה כל משתמש היה יכול למחוק
  //  את הכניסה המהירה של אחרים.
  if (!snap.exists || snap.get("userId") !== uid) {
    throw new HttpsError("not-found", "המכשיר לא נמצא.");
  }
  await ref.delete();
  return { ok: true };
});

/* =============================================================================
 *  addPartner — צירוף בן/בת זוג
 * -----------------------------------------------------------------------------
 *  לכל אחד מבני הזוג חשבון משלו עם **סיסמה משלו**. החשבון נוצר בלי סיסמה,
 *  והלקוח שולח אחר כך מייל קביעת סיסמה. כך אף אחד — כולל בעל החתונה —
 *  אינו מחזיק את הסיסמה של השני, וטעות הקלדה בכתובת לא נותנת לאדם זר
 *  חשבון עובד אלא רק קישור שפג תוקפו.
 * ========================================================================== */

exports.addPartner = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const weddingId = String((request.data && request.data.weddingId) || "");
  const email = normalizeEmail(request.data && request.data.email);

  if (!weddingId) throw new HttpsError("invalid-argument", "חסר מזהה חתונה.");
  if (!email) throw new HttpsError("invalid-argument", "כתובת המייל אינה תקינה.");

  await requireOwner(env, weddingId, uid);

  const owner = await auth.getUser(uid);
  if (owner.email && owner.email.toLowerCase() === email) {
    throw new HttpsError("invalid-argument", "זו כתובת המייל שלכם.");
  }

  let partner;
  let created = false;
  try {
    partner = await auth.getUserByEmail(email);
  } catch (err) {
    if (err.code !== "auth/user-not-found") throw err;
    //  בלי סיסמה: הכניסה היחידה היא דרך קישור קביעת הסיסמה שיישלח למייל.
    partner = await auth.createUser({ email, emailVerified: false });
    created = true;
  }

  if (!created && !partner.emailVerified) {
    throw new HttpsError("failed-precondition", "partner_email_unverified");
  }

  await envRoot(env).collection("users").doc(partner.uid).set(
    { id: partner.uid, email, emailLower: email, createdAt: FieldValue.serverTimestamp() },
    { merge: true }
  );

  const memberRef = weddingRef(env, weddingId).collection("members").doc(partner.uid);
  const existing = await memberRef.get();
  const alreadyMember = existing.exists;

  if (!alreadyMember) {
    await memberRef.set({
      userId: partner.uid,
      email,
      ownerId: uid,
      role: "editor",
      scopes: ["all"],
      createdAt: FieldValue.serverTimestamp(),
      lastSeenAt: null,
    });
    await envRoot(env).collection("users").doc(partner.uid).set(
      { weddingIds: FieldValue.arrayUnion(weddingId) },
      { merge: true }
    );
    await refreshWeddingClaims(env, partner.uid);
  }

  //  needsPasswordSetup אומר ללקוח לשלוח את מייל קביעת הסיסמה.
  return { userId: partner.uid, email, created, alreadyMember, needsPasswordSetup: created };
});

/* =============================================================================
 *  createInvite / acceptInvite — שיתוף מוגבל
 * ========================================================================== */

exports.createInvite = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const data = request.data || {};
  const weddingId = String(data.weddingId || "");
  const role = data.role;
  const scopes = normalizeScopes(data.scopes);
  const email = data.email ? normalizeEmail(data.email) : null;

  if (role !== "editor" && role !== "viewer") {
    throw new HttpsError("invalid-argument", "תפקיד לא חוקי.");
  }
  await requireOwner(env, weddingId, uid);

  //  במסד נשמר רק ה-hash: דליפת האוסף לא מאפשרת לממש הזמנה.
  const token = randomBytes(32).toString("base64url");
  const ref = envRoot(env).collection("invites").doc();

  await ref.set({
    id: ref.id,
    weddingId,
    email,
    role,
    scopes,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    acceptedAt: null,
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  return { id: ref.id, token, role, scopes, email };
});

exports.acceptInvite = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const env = envOf(request.data);
  const token = String((request.data && request.data.token) || "");
  if (!token) throw new HttpsError("invalid-argument", "חסר טוקן.");

  const found = await envRoot(env)
    .collection("invites")
    .where("tokenHash", "==", hashToken(token))
    .limit(1)
    .get();

  if (found.empty) throw new HttpsError("not-found", "ההזמנה אינה קיימת.");

  const inviteRef = found.docs[0].ref;
  const user = await auth.getUser(uid);
  const acceptance = await db.runTransaction(async (tx) => {
    const inviteSnap = await tx.get(inviteRef);
    if (!inviteSnap.exists || inviteSnap.get("tokenHash") !== hashToken(token)) {
      throw new HttpsError("not-found", "ההזמנה אינה קיימת.");
    }
    const invite = inviteSnap.data();
    if (invite.acceptedAt) throw new HttpsError("failed-precondition", "ההזמנה כבר מומשה.");
    if (invite.expiresAt && invite.expiresAt.toDate() < new Date()) {
      throw new HttpsError("deadline-exceeded", "תוקף ההזמנה פג.");
    }
    if (invite.email) {
      if (!user.email || user.email.toLowerCase() !== invite.email) {
        throw new HttpsError("permission-denied", "ההזמנה הונפקה לכתובת מייל אחרת.");
      }
      if (!user.emailVerified) {
        throw new HttpsError("failed-precondition", "invite_email_unverified");
      }
    }

    const weddingDoc = weddingRef(env, invite.weddingId);
    const memberDoc = weddingDoc.collection("members").doc(uid);
    const userDoc = envRoot(env).collection("users").doc(uid);
    const [wedding, membership] = await Promise.all([
      tx.get(weddingDoc),
      tx.get(memberDoc),
    ]);
    if (!wedding.exists) throw new HttpsError("not-found", "החתונה לא נמצאה.");
    if (membership.exists) {
      throw new HttpsError("already-exists", "אתם כבר חברים בחתונה הזו.");
    }

    tx.set(memberDoc, {
      userId: uid,
      email: user.email || "",
      ownerId: wedding.get("ownerId"),
      role: invite.role,
      scopes: normalizeScopes(invite.scopes),
      createdAt: FieldValue.serverTimestamp(),
      lastSeenAt: null,
    });
    tx.set(userDoc, {
      id: uid,
      email: user.email || "",
      emailLower: String(user.email || "").toLowerCase(),
      weddingIds: FieldValue.arrayUnion(invite.weddingId),
    }, { merge: true });
    tx.update(inviteRef, { acceptedAt: FieldValue.serverTimestamp() });
    return { weddingId: invite.weddingId };
  });

  await refreshWeddingClaims(env, uid);
  return acceptance;
});


/* =============================================================================
 *  סנכרון אישורי הגעה מ-iPlan — תוסף כרום + תצוגה מקדימה ואישור מבוקר
 * -----------------------------------------------------------------------------
 *  1. issueIplanSyncToken — מנפיק טוקן לתוסף הכרום (שומר רק SHA-256 ב-iplan/auth).
 *  2. iplanExtensionSync  — נקודת קצה (HTTPS) לתוסף הכרום ששומרת את תמונת המצב
 *                           העדכנית מ-iPlan תחת iplan/snapshot (ללא דריסה אוטומטית
 *                           של מוזמנים, כדי שהמשתמש יאשר בפופ-אפ במערכת).
 *  3. commitIplanRsvpUpdates — מעדכן טרנזקציונית רק את שדה אישור ההגעה של
 *                              המוזמנים ואת יומן הפעילות, ורק לאחר אישור משתמש.
 * ========================================================================== */

async function requireGuestEditor(env, weddingId, uid) {
  const [weddingSnap, memberSnap] = await Promise.all([
    weddingRef(env, weddingId).get(),
    weddingRef(env, weddingId).collection("members").doc(uid).get(),
  ]);
  if (!weddingSnap.exists) {
    throw new HttpsError("not-found", "החתונה לא נמצאה.");
  }
  if (weddingSnap.data().ownerId === uid) {
    return weddingSnap.data();
  }
  if (!memberSnap.exists) {
    throw new HttpsError("permission-denied", "אינכם חברים בחתונה זו.");
  }
  const member = memberSnap.data();
  if (member.role !== "owner" && member.role !== "editor") {
    throw new HttpsError("permission-denied", "הרשאת צפייה בלבד אינה מאפשרת עדכון אישורי הגעה.");
  }
  if (!hasScope(member.scopes, "guests")) {
    throw new HttpsError("permission-denied", "חסרה הרשאה למסך המוזמנים.");
  }
  return weddingSnap.data();
}

function sanitizeIplanRow(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name || "").trim().slice(0, 200);
  const phone = String(raw.phone || "").trim().slice(0, 40);
  const landline = String(raw.landline || "").trim().slice(0, 40);
  if (!name && !phone && !landline) return null;
  const invited = Math.max(1, Math.min(100, Math.round(Number(raw.invited) || 1)));
  const rsvp = ["confirmed", "declined", "maybe", "pending"].includes(raw.rsvp) ? raw.rsvp : "pending";
  const attendingCount =
    rsvp === "confirmed"
      ? Math.max(1, Math.min(100, Math.round(Number(raw.attendingCount) || invited)))
      : 0;
  const hasResponse = Boolean(raw.hasResponse);
  const rawStatus = String(raw.rawStatus || rsvp).slice(0, 40);
  const row = { name, phone, landline, invited, rsvp, attendingCount, hasResponse, rawStatus };
  const breakdown = sanitizeIplanBreakdown(raw.breakdown);
  if (breakdown) row.breakdown = breakdown;
  return row;
}

function sanitizeIplanBreakdown(raw) {
  if (!raw || typeof raw !== "object") return null;
  const count = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  const breakdown = { confirmed: count(raw.confirmed), maybe: count(raw.maybe), declined: count(raw.declined) };
  return breakdown.confirmed + breakdown.maybe + breakdown.declined > 0 ? breakdown : null;
}

exports.issueIplanSyncToken = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const data = request.data || {};
  const env = envOf(data);
  const weddingId = String(data.weddingId || "").trim();
  if (!weddingId) throw new HttpsError("invalid-argument", "חסר מזהה חתונה.");

  await requireGuestEditor(env, weddingId, uid);

  const token = randomBytes(32).toString("base64url");
  const authRef = weddingRef(env, weddingId).collection("iplan").doc("auth");
  await db.runTransaction(async (tx) => {
    const current = await tx.get(authRef);
    const devices = { ...(current.exists ? current.get("devices") || {} : {}) };
    //  The key issued before per-computer keys existed keeps working.
    const legacyHash = current.exists ? current.get("tokenHash") : null;
    if (legacyHash && !devices[legacyHash]) {
      devices[legacyHash] = { issuedBy: current.get("updatedBy") || null, issuedAt: current.get("updatedAt") || null };
    }
    devices[hashToken(token)] = { issuedBy: uid, issuedAt: new Date() };
    const ms = (value) => value?.toMillis?.() ?? value?.getTime?.() ?? 0;
    const kept = Object.entries(devices)
      .sort(([, a], [, b]) => ms(b.issuedAt) - ms(a.issuedAt))
      .slice(0, IPLAN_MAX_DEVICE_KEYS);
    tx.set(authRef, {
      tokenHash: hashToken(token),
      devices: Object.fromEntries(kept),
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { token, weddingId, env };
});

const IPLAN_MAX_DEVICE_KEYS = 6;

function iplanTokenAccepted(authDoc, token) {
  if (!authDoc.exists) return false;
  const hash = hashToken(token);
  return authDoc.get("tokenHash") === hash || Boolean((authDoc.get("devices") || {})[hash]);
}

exports.iplanExtensionSync = onRequest({ region: REGION, cors: true }, async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method Not Allowed" });
    return;
  }

  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const env = body.env === "prod" ? "prod" : "test";
    const weddingId = String(body.weddingId || "").trim();
    const token = String(body.token || "").trim();
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    const eventId = String(body.eventId || "284821").trim().slice(0, 32);

    if (!weddingId || !token) {
      res.status(400).json({ ok: false, error: "חסר מזהה חתונה או טוקן סנכרון." });
      return;
    }

    const authDoc = await weddingRef(env, weddingId).collection("iplan").doc("auth").get();
    if (!iplanTokenAccepted(authDoc, token)) {
      res.status(403).json({ ok: false, error: "טוקן הסנכרון אינו תקף." });
      return;
    }

    if (rawRows.length > 5000) {
      res.status(400).json({ ok: false, error: "מספר השורות חורג מהמקסימום המותר (5000)." });
      return;
    }

    const rows = rawRows.map(sanitizeIplanRow).filter(Boolean);
    const parsedCapture = Date.parse(String(body.capturedAt || ""));
    const capturedAt = new Date(Number.isFinite(parsedCapture) ? Math.min(parsedCapture, Date.now()) : Date.now());
    const deviceLabel = String(body.deviceLabel || "").trim().slice(0, 60);
    const snapshot = { rows, eventId, capturedAt, deviceLabel, source: "extension" };
    const stored = await storeIplanSnapshot(env, weddingId, snapshot);

    //  The browser's live iPlan session lets the server keep downloading while no computer is on.
    const iplanSession = typeof body.iplanSession === "string" ? body.iplanSession.trim() : "";
    if (iplanSession && iplanSession.length <= 8192 && /^[\w%=+/.\-]+$/.test(iplanSession)) {
      await weddingRef(env, weddingId).collection("iplan").doc("serverSession").set({
        cookie: iplanSession,
        eventId,
        deviceLabel,
        savedAt: FieldValue.serverTimestamp(),
        expired: false,
      });
    }

    const mirrorEnv = env === "prod" ? "test" : "prod";
    const mirrorAuthDoc = await weddingRef(mirrorEnv, weddingId).collection("iplan").doc("auth").get();
    if (iplanTokenAccepted(mirrorAuthDoc, token)) {
      await storeIplanSnapshot(mirrorEnv, weddingId, snapshot);
    }

    res.status(200).json({ ok: true, rowCount: rows.length, stale: !stored });
  } catch (err) {
    console.error("iplanExtensionSync error:", err);
    res.status(500).json({ ok: false, error: "שגיאת שרת בסנכרון iPlan." });
  }
});

exports.commitIplanRsvpUpdates = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request);
  const data = request.data || {};
  const env = envOf(data);
  const weddingId = String(data.weddingId || "").trim();
  if (!weddingId) throw new HttpsError("invalid-argument", "חסר מזהה חתונה.");

  await requireGuestEditor(env, weddingId, uid);

  if (!Array.isArray(data.changes)) {
    throw new HttpsError("invalid-argument", "רשימת עדכוני iPlan אינה תקינה.");
  }
  const rawChanges = data.changes;
  if (!rawChanges.length) {
    return { updatedCount: 0, batchId: null };
  }
  if (rawChanges.length > 499) {
    throw new HttpsError("invalid-argument", "אפשר לאשר עד 499 עדכונים בכל פעם.");
  }

  const cleanChanges = rawChanges
    .map((c) => {
      if (!c || c.guestId == null) return null;
      const guestId = Number(c.guestId);
      if (!Number.isSafeInteger(guestId) || guestId < 0) return null;
      const toRsvp = ["confirmed", "declined", "maybe", "pending"].includes(c.toRsvp) ? c.toRsvp : null;
      if (!toRsvp) return null;
      if (!["confirmed", "declined", "maybe", "pending"].includes(c.fromRsvp)) return null;
      const fromRsvp = c.fromRsvp;
      const clean = {
        guestId,
        guestName: String(c.guestName || "").trim().slice(0, 200),
        fromRsvp,
        fromAttendingCount: Math.max(0, Math.round(Number(c.fromAttendingCount) || 0)),
        toRsvp,
        toAttendingCount:
          toRsvp === "confirmed" ? Math.max(1, Math.round(Number(c.toAttendingCount) || 1)) : 0,
      };
      //  הערת פיצול האישורים מ-iPlan נכתבת רק כשהלקוח שלח אותה (לקוחות ישנים לא נוגעים בה).
      if (typeof c.toIplanNotes === "string") clean.toIplanNotes = c.toIplanNotes.slice(0, 500);
      return clean;
    });

  if (cleanChanges.some((change) => !change)) {
    throw new HttpsError("invalid-argument", "אחד או יותר מעדכוני iPlan אינם תקינים.");
  }

  const uniqueGuestIds = new Set(cleanChanges.map((change) => change.guestId));
  if (uniqueGuestIds.size !== cleanChanges.length) {
    throw new HttpsError("invalid-argument", "נמצא יותר מעדכון אחד לאותו מוזמן.");
  }

  return commitIplanChanges(env, weddingId, cleanChanges, {
    source: data.source,
    byUid: uid,
    applyToGuests: data.applyToGuests !== false,
  });
});

async function commitIplanChanges(env, weddingId, cleanChanges, { source, byUid, applyToGuests = true }) {
  const wRef = weddingRef(env, weddingId);
  const batchId = randomUUID();
  const actRef = wRef.collection("activity").doc(batchId);
  const activityEntry = {
    id: batchId,
    batchId,
    at: FieldValue.serverTimestamp(),
    source: String(source || "iplan").slice(0, 40),
    byUid,
    updatedCount: cleanChanges.length,
    changes: cleanChanges.slice(0, 300),
  };

  // Older open clients persist guest rows separately after recording activity.
  if (!applyToGuests) {
    await actRef.set(activityEntry);
    return { updatedCount: cleanChanges.length, batchId, appliedToGuests: false };
  }

  const guestRefs = cleanChanges.map((change) =>
    wRef.collection("guests").doc(String(change.guestId))
  );

  await db.runTransaction(async (tx) => {
    const snapshots = await Promise.all(guestRefs.map((ref) => tx.get(ref)));
    const writes = [];

    for (let index = 0; index < cleanChanges.length; index++) {
      const change = cleanChanges[index];
      const snap = snapshots[index];
      if (!snap.exists || snap.get("deletedAt")) {
        throw new HttpsError("failed-precondition", "אחת הרשומות נמחקה לפני שמירת הסנכרון. רעננו את הבדיקה.");
      }

      const seats = Math.max(1, Number(snap.get("seats")) || 1);
      const currentRsvp = ["confirmed", "declined", "maybe", "pending"].includes(snap.get("rsvp"))
        ? snap.get("rsvp")
        : "pending";
      const storedAttending = snap.get("attendingCount");
      const currentAttendingCount = currentRsvp === "confirmed"
        ? storedAttending != null && Number(storedAttending) > 0
          ? Math.round(Number(storedAttending))
          : seats
        : 0;
      const expectedAttendingCount = change.fromRsvp === "confirmed"
        ? Math.round(Number(change.fromAttendingCount || seats))
        : 0;

      if (currentRsvp !== change.fromRsvp || currentAttendingCount !== expectedAttendingCount) {
        throw new HttpsError(
          "aborted",
          "אישור ההגעה השתנה אחרי פתיחת הבדיקה. רעננו את הסנכרון לפני אישור נוסף."
        );
      }

      const attendingCount = change.toRsvp === "confirmed"
        ? Math.max(1, Math.min(Math.max(100, seats), Math.round(Number(change.toAttendingCount) || seats)))
        : 0;
      writes.push({
        ...change,
        toAttendingCount: attendingCount,
        revision: (Number(snap.get("revision")) || 0) + 1,
      });
    }

    for (let index = 0; index < writes.length; index++) {
      const write = writes[index];
      tx.update(guestRefs[index], {
        rsvp: write.toRsvp,
        attendingCount: write.toAttendingCount,
        ...(write.toIplanNotes !== undefined ? { iplanNotes: write.toIplanNotes } : {}),
        revision: write.revision,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.set(actRef, { ...activityEntry, updatedCount: writes.length, changes: writes.slice(0, 300) });
  });

  return { updatedCount: cleanChanges.length, batchId };
}

/*  Every 5 minutes the server downloads the iPlan export with the session the extension shared,
 *  stores it like an extension upload, applies safe RSVP updates, and then pushes seating changes
 *  serially (never concurrently on the same Rails session).  */
exports.iplanServerSync = onSchedule(
  { region: REGION, schedule: "every 5 minutes", timeZone: "Asia/Jerusalem", timeoutSeconds: 300 },
  async () => {
    const sessions = await db.collectionGroup("iplan").get();
    for (const sessionDoc of sessions.docs) {
      if (sessionDoc.id !== "serverSession" || sessionDoc.get("expired")) continue;
      const weddingDoc = sessionDoc.ref.parent.parent;
      const env = weddingDoc.parent.parent.id;
      try {
        const rsvpStatus = await runIplanServerSync(env, weddingDoc.id, sessionDoc);
        if (rsvpStatus?.ok) {
          await runIplanSeatingServerSync(env, weddingDoc.id, { source: "schedule" });
        }
      } catch (err) {
        console.error("iPlan server sync failed:", { env, weddingId: weddingDoc.id, code: err?.code, err });
      }
    }
  }
);

exports.triggerIplanSeatingSync = onCall({ region: REGION, timeoutSeconds: 300 }, async (request) => {
  const uid = requireAuth(request);
  const data = request.data || {};
  const env = envOf(data);
  const weddingId = String(data.weddingId || "").trim();
  if (!weddingId) throw new HttpsError("invalid-argument", "חסר מזהה חתונה.");

  await requireGuestEditor(env, weddingId, uid);

  return runIplanSeatingServerSync(env, weddingId, {
    source: String(data.source || "client").trim().slice(0, 32) || "client",
    verifyOnly: Boolean(data.verifyOnly),
  });
});

const SEATING_LOCK_TTL_MS = 240_000;
const MAX_AUDIT_DISCREPANCIES = 150;
const MAX_AUDIT_TABLES = 80;

function sanitizeSeatingAudit(audit, { source, error = null } = {}) {
  if (!audit || typeof audit !== "object") return null;
  const rawDiscrepancies = Array.isArray(audit.discrepancies) ? audit.discrepancies : [];
  const rawTables = Array.isArray(audit.tableSummaries) ? audit.tableSummaries : [];
  return {
    exactMatch: Boolean(audit.exactMatch),
    status: audit.exactMatch ? "exact_match" : "drift",
    tablesSignature: String(audit.tablesSignature || ""),
    summary: {
      matchedRecords: Number(audit.summary?.matchedRecords) || 0,
      matchedTables: Number(audit.summary?.matchedTables) || 0,
      totalCheckedTables: Number(audit.summary?.totalCheckedTables) || 0,
      ourSeatedRecords: Number(audit.summary?.ourSeatedRecords) || 0,
      iplanSeatedRecords: Number(audit.summary?.iplanSeatedRecords) || 0,
      ourSeatedSeats: Number(audit.summary?.ourSeatedSeats) || 0,
      iplanSeatedSeats: Number(audit.summary?.iplanSeatedSeats) || 0,
      totalDiscrepancies: Number(audit.summary?.totalDiscrepancies) || 0,
      missingCount: Number(audit.summary?.missingCount) || 0,
      wrongTableCount: Number(audit.summary?.wrongTableCount) || 0,
      extraCount: Number(audit.summary?.extraCount) || 0,
      unverifiableCount: Number(audit.summary?.unverifiableCount) || 0,
      seatMismatchCount: Number(audit.summary?.seatMismatchCount) || 0,
      otherIssueCount: Number(audit.summary?.otherIssueCount) || 0,
      fixableCount: Number(audit.summary?.fixableCount) || 0,
    },
    discrepancies: rawDiscrepancies.slice(0, MAX_AUDIT_DISCREPANCIES).map((d) => ({
      kind: String(d.kind || ""),
      kindLabel: String(d.kindLabel || ""),
      reason: String(d.reason || ""),
      reasonLabel: String(d.reasonLabel || "").slice(0, 200),
      guestId: d.guestId ?? null,
      guestName: String(d.guestName || "").slice(0, 160),
      invitationId: d.invitationId != null ? String(d.invitationId) : null,
      iplanName: String(d.iplanName || "").slice(0, 160),
      ourTableNum: d.ourTableNum ?? null,
      ourTableName: String(d.ourTableName || "").slice(0, 80),
      iplanTableNum: d.iplanTableNum ?? null,
      iplanTableNums: Array.isArray(d.iplanTableNums) ? d.iplanTableNums.slice(0, 10) : [],
      ourSeats: d.ourSeats ?? null,
      iplanSeats: d.iplanSeats ?? null,
    })),
    discrepanciesTruncated: rawDiscrepancies.length > MAX_AUDIT_DISCREPANCIES,
    tableSummaries: rawTables.slice(0, MAX_AUDIT_TABLES).map((t) => ({
      tableNum: Number(t.tableNum) || 0,
      ourTableName: String(t.ourTableName || "").slice(0, 80),
      ourTableSubtitle: String(t.ourTableSubtitle || "").slice(0, 80),
      ourRecords: Number(t.ourRecords) || 0,
      iplanRecords: Number(t.iplanRecords) || 0,
      ourSeats: Number(t.ourSeats) || 0,
      iplanSeats: Number(t.iplanSeats) || 0,
      issueCount: Number(t.issueCount) || 0,
      exactMatch: Boolean(t.exactMatch),
    })),
    source: String(source || ""),
    error: error || null,
  };
}

async function acquireSeatingLock(wRef, runId, source) {
  const lockRef = wRef.collection("iplan").doc("seatingLock");
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(lockRef);
    const expiresAt = snap.exists ? Number(snap.get("expiresAt") || 0) : 0;
    if (snap.exists && expiresAt > now) {
      return false;
    }
    tx.set(lockRef, {
      runId,
      source,
      lockedAt: now,
      expiresAt: now + SEATING_LOCK_TTL_MS,
    });
    return true;
  });
}

async function releaseSeatingLock(wRef, runId) {
  const lockRef = wRef.collection("iplan").doc("seatingLock");
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(lockRef);
    if (snap.exists && snap.get("runId") === runId) {
      tx.delete(lockRef);
    }
  }).catch(() => {});
}

async function runIplanSeatingServerSync(
  env,
  weddingId,
  { fetchImpl, sleepImpl, opDelayMs, source = "server", verifyOnly = false } = {}
) {
  const wRef = weddingRef(env, weddingId);
  const runId = randomUUID();
  const locked = await acquireSeatingLock(wRef, runId, source);
  if (!locked) {
    return { ok: true, skippedBusy: true };
  }

  const snapshotRef = wRef.collection("iplan").doc("snapshot");
  const sessionRef = wRef.collection("iplan").doc("serverSession");
  const status = {
    lastRunAt: FieldValue.serverTimestamp(),
    source,
  };

  try {
    const sessionDoc = await sessionRef.get();
    const cookie = sessionDoc.exists ? String(sessionDoc.get("cookie") || "").trim() : "";
    if (!sessionDoc.exists || !cookie) {
      const errCode = "no_session";
      const patch = {
        seatingAudit: { error: errCode, lastAttemptAt: FieldValue.serverTimestamp(), source },
      };
      if (!verifyOnly) patch.seatingSync = { ...status, ok: false, error: errCode, appliedCount: 0 };
      await snapshotRef.set(patch, { merge: true });
      return { ok: false, verifyOnly, error: errCode, appliedCount: 0, audit: null };
    }
    if (sessionDoc.get("expired")) {
      const errCode = "session_expired";
      const patch = {
        seatingAudit: { error: errCode, lastAttemptAt: FieldValue.serverTimestamp(), source },
      };
      if (!verifyOnly) patch.seatingSync = { ...status, ok: false, error: errCode, appliedCount: 0 };
      await snapshotRef.set(patch, { merge: true });
      return { ok: false, verifyOnly, error: errCode, appliedCount: 0, audit: null };
    }

    const res = await syncWeddingSeatingToIplan({
      weddingDocRef: wRef,
      cookie,
      eventId: sessionDoc.get("eventId") || "284821",
      fetchImpl,
      sleepImpl,
      verifyOnly,
      ...(opDelayMs !== undefined ? { opDelayMs } : {}),
    });

    if (res.refreshedCookie && res.refreshedCookie !== cookie) {
      await sessionRef.update({
        cookie: res.refreshedCookie,
        refreshedAt: FieldValue.serverTimestamp(),
      });
    }

    const cleanAudit = sanitizeSeatingAudit(res.audit, { source, error: null });
    const checkedAtIso = new Date().toISOString();
    const patch = {};

    if (cleanAudit) {
      patch.seatingAudit = {
        ...cleanAudit,
        checkedAt: FieldValue.serverTimestamp(),
        lastAttemptAt: FieldValue.serverTimestamp(),
      };
    }

    if (!verifyOnly) {
      Object.assign(status, {
        ok: res.ok === true,
        error: res.error || null,
        firstError: res.firstError || null,
        appliedCount: Number(res.appliedCount) || 0,
        assignCount: Number(res.assignCount) || 0,
        moveCount: Number(res.moveCount) || 0,
        removeCount: Number(res.removeCount) || 0,
        reserveCount: Number(res.reserveCount) || 0,
        unchangedCount: Number(res.unchangedCount) || 0,
        skippedCount: Number(res.skippedCount) || 0,
        remainingCount: Number(res.remainingCount) || 0,
        ...(res.ok === true ? { lastSyncedAt: FieldValue.serverTimestamp() } : {}),
      });
      patch.seatingSync = status;
    }

    if (Object.keys(patch).length > 0) {
      await snapshotRef.set(patch, { merge: true });
    }

    return {
      ok: res.ok === true,
      verifyOnly,
      error: res.error || null,
      firstError: res.firstError || null,
      appliedCount: Number(res.appliedCount) || 0,
      assignCount: Number(res.assignCount) || 0,
      moveCount: Number(res.moveCount) || 0,
      removeCount: Number(res.removeCount) || 0,
      reserveCount: Number(res.reserveCount) || 0,
      unchangedCount: Number(res.unchangedCount) || 0,
      skippedCount: Number(res.skippedCount) || 0,
      remainingCount: Number(res.remainingCount) || 0,
      audit: cleanAudit ? { ...cleanAudit, checkedAt: checkedAtIso, lastAttemptAt: checkedAtIso } : null,
    };
  } catch (err) {
    if (err?.refreshedCookie) {
      await sessionRef.update({
        cookie: err.refreshedCookie,
        refreshedAt: FieldValue.serverTimestamp(),
      }).catch(() => {});
    }
    const code = err?.code;
    let errCode = "sync_failed";
    if (code === "session_expired") {
      await sessionRef.update({ expired: true, expiredAt: FieldValue.serverTimestamp() }).catch(() => {});
      errCode = "session_expired";
    } else if (code === "cloudflare_blocked") {
      // Do NOT mark serverSession expired on Cloudflare challenge so RSVP sync keeps running.
      errCode = "cloudflare_blocked";
    } else {
      console.error("iPlan seating server sync failed:", err);
    }
    const patch = {
      seatingAudit: { error: errCode, lastAttemptAt: FieldValue.serverTimestamp(), source },
    };
    if (!verifyOnly) patch.seatingSync = { ...status, ok: false, error: errCode, appliedCount: 0 };
    await snapshotRef.set(patch, { merge: true });
    return { ok: false, verifyOnly, error: errCode, appliedCount: 0, audit: null };
  } finally {
    await releaseSeatingLock(wRef, runId);
  }
}

async function runIplanServerSync(env, weddingId, sessionDoc, { fetchImpl } = {}) {
  const wRef = weddingRef(env, weddingId);
  const snapshotRef = wRef.collection("iplan").doc("snapshot");
  const status = { lastRunAt: FieldValue.serverTimestamp() };
  try {
    const { rows: rawRows, refreshedCookie } = await downloadIplanRows({
      cookie: sessionDoc.get("cookie"),
      eventId: sessionDoc.get("eventId") || "284821",
      fetchImpl,
    });
    if (refreshedCookie && refreshedCookie !== sessionDoc.get("cookie")) {
      await sessionDoc.ref.update({ cookie: refreshedCookie, refreshedAt: FieldValue.serverTimestamp() });
    }
    const rows = rawRows.map(sanitizeIplanRow).filter(Boolean);
    const capturedAt = new Date();
    await storeIplanSnapshot(env, weddingId, {
      rows,
      eventId: sessionDoc.get("eventId") || "284821",
      capturedAt,
      deviceLabel: "שרת (אוטומטי)",
      source: "server",
    });
    const changes = await planAutoChanges(wRef, rows, capturedAt);
    let applied = 0;
    if (changes.length) {
      try {
        const result = await commitIplanChanges(env, weddingId, cleanIplanChanges(changes), {
          source: "iplan-auto",
          byUid: "server",
        });
        applied = result.updatedCount;
      } catch (err) {
        //  A device applied the same answers a moment earlier; the next run settles it.
        if (err?.code !== "aborted") throw err;
      }
    }
    Object.assign(status, { ok: true, error: null, rowCount: rows.length, appliedCount: applied });
  } catch (err) {
    const expired = err?.code === "session_expired";
    if (expired) await sessionDoc.ref.update({ expired: true, expiredAt: FieldValue.serverTimestamp() });
    Object.assign(status, { ok: false, error: expired ? "session_expired" : "download_failed" });
    if (!expired) console.error("iPlan server download failed:", err);
  }
  await snapshotRef.set({ serverSync: status }, { merge: true });
  return status;
}

function cleanIplanChanges(changes) {
  return changes.map((c) => ({
    guestId: Number(c.guestId),
    guestName: String(c.guestName || "").trim().slice(0, 200),
    fromRsvp: c.fromRsvp,
    fromAttendingCount: Math.max(0, Math.round(Number(c.fromAttendingCount) || 0)),
    toRsvp: c.toRsvp,
    toAttendingCount: c.toRsvp === "confirmed" ? Math.max(1, Math.round(Number(c.toAttendingCount) || 1)) : 0,
    ...(typeof c.toIplanNotes === "string" ? { toIplanNotes: c.toIplanNotes.slice(0, 500) } : {}),
  }));
}

/** Stores an iPlan snapshot unless one read from iPlan later is already there (two sources upload independently). */
async function storeIplanSnapshot(env, weddingId, { rows, eventId, capturedAt, deviceLabel, source }) {
  const snapshotRef = weddingRef(env, weddingId).collection("iplan").doc("snapshot");
  return db.runTransaction(async (tx) => {
    const current = await tx.get(snapshotRef);
    const currentCapture = current.exists ? current.get("capturedAt")?.toDate?.() : null;
    if (currentCapture && currentCapture.getTime() > capturedAt.getTime()) return false;
    tx.set(snapshotRef, {
      rows,
      rowCount: rows.length,
      eventId,
      source,
      capturedAt,
      deviceLabel,
      syncedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return true;
  });
}

/* =============================================================================
 *  analyzeHallSketch — AI vision analysis of an uploaded hall sketch image
 * -----------------------------------------------------------------------------
 *  Allowed for wedding owners or the app admin. Uses GEMINI_API_KEY secret on
 *  the server only (never exposed to clients) and enforces an hourly quota.
 * ========================================================================== */

const ALLOWED_SKETCH_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_SKETCH_BYTES = 6 * 1024 * 1024;
const SKETCH_WINDOW_MS = 60 * 60 * 1000;

exports.analyzeHallSketch = onCall(
  {
    region: REGION,
    timeoutSeconds: 180,
    memory: "512MiB",
    secrets: [GEMINI_API_KEY],
  },
  async (request) => {
    const uid = requireAuth(request);
    const data = request.data || {};
    const env = envOf(data);
    const weddingId = String(data.weddingId || "").trim();
    if (!weddingId) {
      throw new HttpsError("invalid-argument", "חסר מזהה חתונה.");
    }

    const email = String(request.auth.token?.email || "").toLowerCase();
    const isAdmin = email === ADMIN_EMAIL;
    if (!isAdmin) {
      await requireOwner(env, weddingId, uid);
    } else {
      const snap = await weddingRef(env, weddingId).get();
      if (!snap.exists) throw new HttpsError("not-found", "החתונה לא נמצאה.");
    }

    const mimeType = String(data.mimeType || "").trim().toLowerCase();
    if (!ALLOWED_SKETCH_MIMES.has(mimeType)) {
      throw new HttpsError("invalid-argument", "סוג קובץ לא נתמך (PNG, JPG או WEBP בלבד).");
    }

    const imageBase64 = String(data.imageBase64 || "").trim();
    if (!imageBase64) {
      throw new HttpsError("invalid-argument", "חסר תוכן תמונת הסקיצה.");
    }
    const approxBytes = Math.floor((imageBase64.length * 3) / 4);
    if (approxBytes > MAX_SKETCH_BYTES) {
      throw new HttpsError("invalid-argument", "התמונה גדולה מדי (עד 6MB לאחר עיבוד).");
    }

    const width = Math.round(Number(data.width));
    const height = Math.round(Number(data.height));
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width < 100 ||
      height < 100 ||
      width > 8000 ||
      height > 8000
    ) {
      throw new HttpsError("invalid-argument", "מידות התמונה אינן תקינות.");
    }

    // Rolling 1-hour rate limit per wedding (owner: 15/h, admin: 40/h)
    const maxPerHour = isAdmin ? 40 : 15;
    const quotaRef = weddingRef(env, weddingId).collection("settings").doc("aiQuota");
    const nowMs = Date.now();
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(quotaRef);
      const prev = snap.exists ? snap.data() || {} : {};
      const calls = Array.isArray(prev.sketchCalls)
        ? prev.sketchCalls.filter((ts) => Number.isFinite(ts) && nowMs - ts < SKETCH_WINDOW_MS)
        : [];
      if (calls.length >= maxPerHour) {
        throw new HttpsError(
          "resource-exhausted",
          "הגעתם למגבלת ניתוחי הסקיצה לשעה האחרונה. נסו שוב מאוחר יותר."
        );
      }
      calls.push(nowMs);
      tx.set(quotaRef, { sketchCalls: calls, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });

    const apiKey = (emulatorMode ? process.env.GEMINI_API_KEY : GEMINI_API_KEY.value()) || "";
    try {
      return await analyzeSketchWithGemini({
        apiKey,
        imageBase64,
        mimeType,
        width,
        height,
      });
    } catch (err) {
      const raw = String(err?.rawMessage || err?.message || "");
      console.error("analyzeHallSketch failed:", raw.slice(0, 400));
      if (err?.code === "missing_api_key") {
        throw new HttpsError("failed-precondition", "מפתח ה־AI עדיין לא הוגדר בשרת.");
      }
      if (err?.status === 402 || /\b402\b|payment|billing|balance/i.test(raw)) {
        throw new HttpsError(
          "failed-precondition",
          "יתרת החיוב בחשבון Gemini AI אזלה. יש להשלים תשלום ולנסות שוב."
        );
      }
      if (err?.status === 429 || /\b429\b|quota|rate limit/i.test(raw)) {
        throw new HttpsError(
          "resource-exhausted",
          "עומס זמני בשירות Gemini AI. המתינו דקה ונסו שוב."
        );
      }
      if (/timeout|deadline|aborted/i.test(raw)) {
        throw new HttpsError(
          "deadline-exceeded",
          "הניתוח ארך זמן רב מדי. נסו תמונה ברורה יותר או הקטינו אותה ונסו שוב."
        );
      }
      if (err?.code === "invalid_json") {
        throw new HttpsError(
          "internal",
          "לא התקבל פלט תקין ממודל ה־AI. נסו להריץ שוב."
        );
      }
      throw new HttpsError("internal", "ניתוח הסקיצה נכשל. נסו שוב בעוד מספר רגעים.");
    }
  }
);

//  Exposed only to the emulator test, never in a deployment.
if (process.env.IPLAN_SERVER_SYNC_TEST === "1") {
  module.exports.__test = { runIplanServerSync, runIplanSeatingServerSync };
}

