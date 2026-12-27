const fs = require("fs");
const path = require("path");

describe("membership request authorization", () => {
  test("all membership mutation endpoints verify ownership against the membership student", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../functions/membership-management.js"),
        "utf8",
    );

    expect(source.match(/verifyStudentRequest\(/g)).toHaveLength(3);
    expect(source.match(/membershipData\.studentId/g).length).toBeGreaterThanOrEqual(4);
  });

  test("membership clients send Firebase bearer tokens", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../student-portal/prepay/payment-service.js"),
        "utf8",
    );

    expect(source).toContain("MEMBERSHIP_TOGGLE_AUTORENEW");
    expect(source).toContain("MEMBERSHIP_CANCEL");
    expect(source).toContain("MEMBERSHIP_UPDATE_PAYMENT");
    expect(source.match(/getIdToken\(\)/g).length).toBeGreaterThanOrEqual(3);
  });
});
