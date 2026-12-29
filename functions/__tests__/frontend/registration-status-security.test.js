const fs = require("fs");
const path = require("path");

describe("pre-auth registration status access", () => {
  test("portal loads Functions SDK before registration lookups", () => {
    const portal = fs.readFileSync(
        path.join(__dirname, "../../../student-portal/index.html"),
        "utf8",
    );
    const sdk = portal.indexOf("firebase-functions-compat.js");
    const config = portal.indexOf("../config/firebase-config.js");
    const validator = portal.indexOf("js/services/email-validator.js");

    expect(sdk).toBeGreaterThan(-1);
    expect(sdk).toBeLessThan(config);
    expect(sdk).toBeLessThan(validator);
  });

  test("client registration lookups use the callable instead of public collection reads", () => {
    const validator = fs.readFileSync(
        path.join(__dirname, "../../../student-portal/js/services/email-validator.js"),
        "utf8",
    );
    const login = fs.readFileSync(
        path.join(__dirname, "../../../student-portal/js/login.js"),
        "utf8",
    );
    const passwordReset = fs.readFileSync(
        path.join(__dirname, "../../../js/password-reset-utils.js"),
        "utf8",
    );

    expect(validator).toContain("httpsCallable('checkRegistrationStatus')");
    expect(validator).not.toContain("collection('students')");
    expect(validator).not.toContain("collection('users')");
    expect(login.indexOf("await user.getIdToken(true)")).toBeLessThan(
        login.indexOf("collection('students')"),
    );
    expect(login).not.toContain("collection('users').where");
    expect(passwordReset).not.toContain("collection('students')");
    expect(passwordReset).not.toContain("collection('users')");
  });

  test("Firestore rules deny public student and user collection reads", () => {
    const rules = fs.readFileSync(
        path.join(__dirname, "../../../config/firestore.rules"),
        "utf8",
    );

    expect(rules).not.toMatch(/students\/\{studentId\}[\s\S]*request\.query\.limit <= 10/);
    expect(rules).not.toMatch(/users\/\{userId\}[\s\S]*request\.query\.limit <= 10/);
    expect(rules).toMatch(/allow create: if request\.auth != null\s+&&\s+request\.auth\.uid == userId/);
  });
});
