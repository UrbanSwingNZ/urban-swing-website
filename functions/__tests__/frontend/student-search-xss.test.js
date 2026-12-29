const fs = require("fs");
const path = require("path");

describe("student search rendering", () => {
  test("history search uses DOM text nodes for student names and emails", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../admin/check-in/js/history-student-search.js"),
        "utf8",
    );

    expect(source).not.toContain('${getStudentFullName(student)}');
    expect(source).not.toContain('${student.email');
    expect(source).toMatch(/name\.textContent\s*=.*getStudentFullName/);
    expect(source).toMatch(/email\.textContent\s*=.*student\.email/);
  });

  test("workshop invitation search uses DOM text nodes for student names", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../admin/workshops/workshop-modals.js"),
        "utf8",
    );

    expect(source).not.toContain('<div class="search-result-item"');
    expect(source).toContain('result.textContent = `${student.firstName} ${student.lastName}`');
  });
});
