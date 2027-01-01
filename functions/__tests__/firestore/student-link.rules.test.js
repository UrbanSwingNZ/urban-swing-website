// Run only with the Firestore emulator and a demo project.
const host = process.env.FIRESTORE_EMULATOR_HOST;
const projectId = "demo-urban-swing-bpm";
const describeEmulator = host ? describe : describe.skip;

describeEmulator("student account linking rules", () => {
  const root = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;
  const prefix = `student-link-${process.pid}`;
  const studentId = `${prefix}-student`;
  const email = `${prefix}@example.test`;
  const value = (s) => ({stringValue: s});

  function token(uid, tokenEmail, verified) {
    const now = Math.floor(Date.now() / 1000);
    const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
    return `${encode({alg: "none", typ: "JWT"})}.${encode({
      sub: uid, user_id: uid, aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      iat: now, exp: now + 3600, email: tokenEmail,
      email_verified: verified, firebase: {sign_in_provider: "password"},
    })}.`;
  }

  async function request(method, doc, fields, auth) {
    return fetch(`${root}/${doc}`, {
      method,
      headers: {"Content-Type": "application/json", Authorization: `Bearer ${auth}`},
      body: fields ? JSON.stringify({fields}) : undefined,
    });
  }

  async function queryStudents(auth) {
    return fetch(`${root}:runQuery`, {
      method: "POST",
      headers: {"Content-Type": "application/json", Authorization: `Bearer ${auth}`},
      body: JSON.stringify({structuredQuery: {
        from: [{collectionId: "students"}],
        where: {fieldFilter: {
          field: {fieldPath: "email"}, op: "EQUAL", value: value(email),
        }},
        limit: 2,
      }}),
    });
  }

  function profile(id = studentId, profileEmail = email) {
    return {
      email: value(profileEmail), firstName: value("First"), lastName: value("Last"),
      studentId: value(id), role: value("student"),
      createdAt: {timestampValue: new Date().toISOString()},
    };
  }

  beforeAll(async () => {
    const response = await request("PATCH", `students/${studentId}`, {
      email: value(email), firstName: value("First"), lastName: value("Last"),
      phoneNumber: value("123"), emailConsent: {booleanValue: true},
      registeredAt: {timestampValue: new Date().toISOString()},
    }, "owner");
    expect(response.status).toBe(200);
  });

  test("requires a verified email matching both student and profile", async () => {
    const unverified = `${prefix}-unverified`;
    expect((await request("PATCH", `users/${unverified}`, profile(),
        token(unverified, email, false))).status).toBe(403);
    expect((await request("GET", `students/${studentId}`, undefined,
        token(unverified, email, false))).status).toBe(403);
    expect((await queryStudents(token(unverified, email, false))).status).toBe(403);

    const wrong = `${prefix}-wrong`;
    const wrongToken = token(wrong, "other@example.test", true);
    expect((await request("PATCH", `users/${wrong}`, profile(), wrongToken)).status).toBe(403);
    expect((await request("PATCH", `users/${wrong}`,
        profile(studentId, "other@example.test"), wrongToken)).status).toBe(403);
    expect((await request("PATCH", `users/${wrong}`,
        profile(`${prefix}-missing`, "other@example.test"), wrongToken)).status).toBe(403);

    const valid = `${prefix}-valid`;
    expect((await queryStudents(token(valid, email, true))).status).toBe(200);
    expect((await request("PATCH", `users/${valid}`, profile(),
        token(valid, email, true))).status).toBe(200);
  });

  test("does not allow a verified caller to create another user's profile", async () => {
    const caller = `${prefix}-caller`;
    expect((await request("PATCH", `users/${prefix}-other`, profile(),
        token(caller, email, true))).status).toBe(403);
  });

  test("preserves access for an existing unverified linked student", async () => {
    const uid = `${prefix}-legacy`;
    expect((await request("PATCH", `users/${uid}`, profile(), "owner")).status).toBe(200);
    expect((await request("GET", `students/${studentId}`, undefined,
        token(uid, email, false))).status).toBe(200);
    expect((await queryStudents(token(uid, email, false))).status).toBe(200);
  });

  test("students cannot change their email directly, but can update other profile fields", async () => {
    const uid = `${prefix}-email-update`;
    expect((await request("PATCH", `users/${uid}`, profile(), "owner")).status).toBe(200);
    const auth = token(uid, email, true);
    async function updateField(field, fieldValue) {
      return fetch(`${root}/students/${studentId}?updateMask.fieldPaths=${field}`, {
        method: "PATCH",
        headers: {"Content-Type": "application/json", Authorization: `Bearer ${auth}`},
        body: JSON.stringify({fields: {[field]: value(fieldValue)}}),
      });
    }
    expect((await updateField("email", "different@example.test")).status).toBe(403);
    expect((await updateField("phoneNumber", "456")).status).toBe(200);
  });

  test("students cannot read or modify server-controlled email change history", async () => {
    const uid = `${prefix}-change-history`;
    const doc = `studentEmailChanges/${uid}`;
    expect((await request("PATCH", doc, {state: value("pending")}, "owner")).status).toBe(200);
    expect((await request("GET", doc, undefined, token(uid, email, true))).status).toBe(403);
    expect((await request("PATCH", doc, {state: value("completed")}, token(uid, email, true))).status).toBe(403);
  });

  test("only the account owner can store and recover setup acceptance", async () => {
    const uid = `${prefix}-setup`;
    const auth = token(uid, email, false);
    const doc = `pendingPortalSetups/${uid}`;
    expect((await request("PATCH", doc, {termsAccepted: {booleanValue: true}}, auth)).status).toBe(200);
    expect((await request("GET", doc, undefined, auth)).status).toBe(200);
    expect((await request("GET", doc, undefined,
        token(`${prefix}-other`, email, true))).status).toBe(403);
    expect((await request("PATCH", doc, {termsAccepted: {booleanValue: true}},
        token(`${prefix}-other`, email, true))).status).toBe(403);
    expect((await request("PATCH", doc, {termsAccepted: {booleanValue: false}}, auth)).status).toBe(403);
  });

  test("allows verified setup to link the profile and record accepted terms atomically", async () => {
    const uid = `${prefix}-complete`;
    const pending = `pendingPortalSetups/${uid}`;
    expect((await request("PATCH", pending, {termsAccepted: {booleanValue: true}},
        token(uid, email, false))).status).toBe(200);
    const parent = `projects/${projectId}/databases/(default)/documents`;
    const response = await fetch(`${root}:commit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token(uid, email, true)}`,
      },
      body: JSON.stringify({writes: [
        {update: {name: `${parent}/users/${uid}`, fields: profile()}},
        {update: {
          name: `${parent}/students/${studentId}`,
          fields: {
            termsAccepted: {booleanValue: true},
            updatedAt: {timestampValue: new Date().toISOString()},
          },
        }, updateMask: {fieldPaths: ["termsAccepted", "updatedAt"]}},
        {delete: `${parent}/${pending}`},
      ]}),
    });
    expect(response.status).toBe(200);
  });
});
