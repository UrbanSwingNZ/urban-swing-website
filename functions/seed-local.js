const admin = require("firebase-admin");

const projectId = "demo-urban-swing-test";
if (process.env.GCLOUD_PROJECT !== projectId ||
    process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Seeding requires the demo project and both local emulators");
}

admin.initializeApp({projectId});
const db = admin.firestore();
const password = "LocalTestOnly123!";

/** Populate the local demo emulators with disposable fixtures. */
async function seed() {
  const auth = admin.auth();
  await auth.createUser({
    uid: "local-admin",
    email: "dance@urbanswing.co.nz",
    password,
    emailVerified: true,
  });
  await auth.createUser({
    uid: "local-student",
    email: "student@urban-swing.test",
    password,
    emailVerified: true,
  });

  const now = admin.firestore.Timestamp.now();
  const batch = db.batch();
  const add = (collection, id, data) =>
    batch.set(db.collection(collection).doc(id), data);
  add("users", "local-admin", {
    email: "dance@urbanswing.co.nz", firstName: "Local", lastName: "Admin",
    role: "admin", createdAt: now,
  });
  add("users", "local-student", {
    email: "student@urban-swing.test", firstName: "Local", lastName: "Student",
    role: "student", studentId: "local-student", createdAt: now,
  });
  add("students", "local-student", {
    firstName: "Local", lastName: "Student", email: "student@urban-swing.test",
    phoneNumber: "0000000000", emailConsent: true, termsAccepted: true,
    registeredAt: now, createdAt: now,
  });
  add("students", "local-unlinked", {
    firstName: "Unlinked", lastName: "Student",
    email: "unlinked@urban-swing.test",
    phoneNumber: "0000000000", emailConsent: true, registeredAt: now,
  });
  add("casualRates", "local-casual", {
    name: "Casual Entry", price: 18, isActive: true, isPromo: false,
    showOnRegistration: true,
  });
  add("casualRates", "local-student-casual", {
    name: "Student Casual Entry", price: 15, isActive: true, isPromo: false,
    showOnRegistration: true,
  });
  add("concessionPackages", "local-five", {
    name: "Five classes", numberOfClasses: 5, price: 75, expiryMonths: 3,
    isActive: true, isPromo: false, showOnRegistration: true,
  });
  add("workshops", "local-workshop", {
    name: "Local Test Workshop", topic: "Practice",
    description: "Test data only",
    date: admin.firestore.Timestamp.fromDate(
        new Date(Date.now() + 14 * 86400000)),
    cost: 20, status: "published", openToAll: true, invitedStudents: [],
    registeredStudents: [], checkedInStudents: [], videos: [], createdAt: now,
  });
  await batch.commit();
  console.log("Local fixtures created. See docs/local-testing.md for logins.");
}

seed().catch((error) => {
  console.error("Could not create local demo fixtures:", error.message);
  process.exitCode = 1;
});
