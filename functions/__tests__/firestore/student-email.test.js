// Run only with disposable Auth and Firestore emulators.
const enabled = process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST;
const describeEmulator = enabled ? describe : describe.skip;

describeEmulator("student email reconciliation", () => {
  const admin = require("firebase-admin");
  const projectId = "demo-urban-swing-bpm";
  const app = admin.apps.length ? admin.app() : admin.initializeApp({projectId});
  const db = app.firestore();
  const auth = app.auth();
  const reconcile = require("../../student-email").reconcileStudentEmail.run;
  const prefix = `email-${process.pid}-${Date.now()}`;
  let sequence = 0;
  const cleanup = [];

  async function fixture() {
    const id = `${prefix}-${sequence++}`;
    const oldEmail = `${id}@example.test`;
    const uid = `${id}-user`;
    const studentRef = db.collection("students").doc(`${id}-student`);
    const userRef = db.collection("users").doc(uid);
    const changeRef = db.collection("studentEmailChanges").doc(uid);
    await auth.createUser({uid, email: oldEmail, emailVerified: true, password: "ExamplePassword123!"});
    await studentRef.set({email: oldEmail});
    await userRef.set({email: oldEmail, role: "student", studentId: studentRef.id});
    cleanup.push(async () => {
      await Promise.all([studentRef.delete(), userRef.delete(), changeRef.delete(), auth.deleteUser(uid)]);
    });
    return {uid, oldEmail, studentRef, userRef};
  }

  function request(uid, data = {}) {
    return {auth: {uid, token: {auth_time: Math.floor(Date.now() / 1000)}}, data};
  }

  afterAll(async () => {
    await Promise.all(cleanup.map((remove) => remove()));
    await app.delete();
  });

  test("synchronizes verified changes and reversals idempotently", async () => {
    const {uid, oldEmail, studentRef, userRef} = await fixture();
    const newEmail = `${prefix}-new@example.test`;
    expect(await reconcile(request(uid, {proposedEmail: newEmail}))).toEqual({synchronized: false});
    expect((await studentRef.get()).data().email).toBe(oldEmail);

    await auth.updateUser(uid, {email: newEmail, emailVerified: true});
    expect(await reconcile(request(uid))).toEqual({synchronized: true});
    expect((await studentRef.get()).data().email).toBe(newEmail);
    expect((await userRef.get()).data().email).toBe(newEmail);
    expect(await reconcile(request(uid))).toEqual({synchronized: false});

    const response = await fetch(
        `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${projectId}/oobCodes`,
    );
    const {oobCodes} = await response.json();
    const recovery = oobCodes.find((code) => code.requestType === "RECOVER_EMAIL" && code.email === oldEmail);
    expect(recovery).toBeDefined();
    const applied = await fetch(
        `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo`,
        {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({oobCode: recovery.oobCode}),
        },
    );
    expect(applied.ok).toBe(true);
    expect((await auth.getUser(uid)).emailVerified).toBe(true);
    expect(await reconcile(request(uid))).toEqual({synchronized: true});
    expect((await studentRef.get()).data().email).toBe(oldEmail);
    expect((await userRef.get()).data().email).toBe(oldEmail);
  });

  test("reconciles an email verified through the Auth email-change action", async () => {
    const {uid, oldEmail, studentRef, userRef} = await fixture();
    const newEmail = `${prefix}-action@example.test`;
    await reconcile(request(uid, {proposedEmail: newEmail}));
    const host = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
    async function post(endpoint, data) {
      const response = await fetch(`${host}/identitytoolkit.googleapis.com/v1/${endpoint}?key=demo`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(data),
      });
      expect(response.ok).toBe(true);
      return response.json();
    }
    const signedIn = await post("accounts:signInWithPassword", {
      email: oldEmail, password: "ExamplePassword123!", returnSecureToken: true,
    });
    await post("accounts:sendOobCode", {
      requestType: "VERIFY_AND_CHANGE_EMAIL", idToken: signedIn.idToken, newEmail,
    });
    const response = await fetch(`${host}/emulator/v1/projects/${projectId}/oobCodes`);
    const {oobCodes} = await response.json();
    const action = oobCodes.find((code) =>
      code.requestType === "VERIFY_AND_CHANGE_EMAIL" && code.newEmail === newEmail);
    expect(action).toBeDefined();
    expect(new URL(action.oobLink).searchParams.get("mode")).toBe("verifyAndChangeEmail");
    expect((await studentRef.get()).data().email).toBe(oldEmail);
    await post("accounts:update", {oobCode: action.oobCode});
    expect((await auth.getUser(uid)).emailVerified).toBe(true);
    expect(await reconcile(request(uid))).toEqual({synchronized: true});
    expect((await studentRef.get()).data().email).toBe(newEmail);
    expect((await userRef.get()).data().email).toBe(newEmail);
  });

  test("refuses unverified, conflicting, or inconsistent changes without writes", async () => {
    const {uid, oldEmail, studentRef, userRef} = await fixture();
    const newEmail = `${prefix}-unverified@example.test`;
    await reconcile(request(uid, {proposedEmail: newEmail}));
    await auth.updateUser(uid, {email: newEmail, emailVerified: false});
    await expect(reconcile(request(uid))).rejects.toMatchObject({
      details: {reason: "email-not-verified"},
    });
    expect((await studentRef.get()).data().email).toBe(oldEmail);

    await auth.updateUser(uid, {emailVerified: true});
    const duplicate = db.collection("students").doc(`${prefix}-duplicate`);
    cleanup.push(() => duplicate.delete());
    await duplicate.set({email: newEmail});
    await expect(reconcile(request(uid))).rejects.toThrow("contact Urban Swing");
    expect((await userRef.get()).data().email).toBe(oldEmail);
    await duplicate.delete();

    await studentRef.update({email: `${prefix}-unrelated@example.test`});
    await expect(reconcile(request(uid))).rejects.toThrow("do not match");
    expect((await userRef.get()).data().email).toBe(oldEmail);
  });

  test("does not overwrite an unrelated historical email mismatch", async () => {
    const {uid, oldEmail, studentRef, userRef} = await fixture();
    await auth.updateUser(uid, {
      email: `${prefix}-unrelated-auth@example.test`, emailVerified: true,
    });
    await expect(reconcile(request(uid))).rejects.toThrow("could not be matched");
    expect((await studentRef.get()).data().email).toBe(oldEmail);
    expect((await userRef.get()).data().email).toBe(oldEmail);
  });

  test("does not disclose whether proposed addresses exist and rejects stale authentication", async () => {
    const first = await fixture();
    const other = await fixture();
    await expect(reconcile(request(first.uid, {proposedEmail: other.oldEmail})))
        .resolves.toEqual({synchronized: false});
    const stale = request(first.uid, {proposedEmail: `${prefix}-available@example.test`});
    stale.auth.token.auth_time -= 301;
    await expect(reconcile(stale)).rejects.toThrow("confirm your password");
    expect((await first.studentRef.get()).data().email).toBe(first.oldEmail);
  });
});
