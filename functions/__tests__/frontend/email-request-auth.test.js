const fs = require("fs");
const path = require("path");

describe("email endpoint authorization", () => {
  test("staff-triggered email functions require authenticated staff", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../functions/email-notifications.js"),
        "utf8",
    );

    expect(source).toContain("async function requireStaffRequest(request)");
    expect(source.match(/await requireStaffRequest\(request\)/g)).toHaveLength(3);
  });

  test("server-only membership email callables are private", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../functions/email-notifications.js"),
        "utf8",
    );

    expect(source.match(/invoker: 'private'/g)).toHaveLength(3);
  });
});
