const fs = require("fs");
const path = require("path");

describe("workshop request authorization", () => {
  test("payment and admin registration require a bearer token", () => {
    const payment = fs.readFileSync(
        path.join(__dirname, "../../../functions/process-workshop-payment.js"),
        "utf8",
    );
    const adminRegistration = fs.readFileSync(
        path.join(__dirname, "../../../admin/workshops/workshop-modals.js"),
        "utf8",
    );

    expect(payment).toContain("verifyStudentRequest(request, data.studentId)");
    expect(payment).toContain("authResult.status !== 200");
    expect(adminRegistration).toContain("getIdToken()");
    expect(adminRegistration).toContain("'Authorization': `Bearer ${token}`");
  });

  test("shared request auth supports student ownership and staff roles", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../functions/request-auth.js"),
        "utf8",
    );

    expect(source).toContain("verifyIdToken");
    expect(source).toContain("callerData.studentId === studentId");
    expect(source).toContain("role === \"admin\" || role === \"front-desk\"");
  });
});
