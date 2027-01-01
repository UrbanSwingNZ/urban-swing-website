const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(
    path.join(__dirname, "../../../admin/student-database/js/data.js"), "utf8",
);

function setup(linked) {
  const update = jest.fn().mockResolvedValue(undefined);
  const users = {
    where: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    get: jest.fn().mockResolvedValue({empty: !linked}),
  };
  const context = vm.createContext({
    window: {addEventListener: jest.fn()},
    db: {collection: (name) => name === "users" ? users : {doc: () => ({update})}},
    firebase: {firestore: {FieldValue: {serverTimestamp: () => "timestamp"}}},
    console: {error: jest.fn()},
  });
  vm.runInContext(source, context);
  vm.runInContext("allStudentsData = [{id: 'student-id', email: 'old@example.test'}]", context);
  return {context, update, users};
}

test("staff cannot change the email of a linked student", async () => {
  const {context, update} = setup(true);
  await expect(context.updateStudent("student-id", {email: "new@example.test"}))
      .rejects.toMatchObject({code: "linked-student-email"});
  expect(update).not.toHaveBeenCalled();
});

test("staff can change an unlinked student's email and other fields", async () => {
  const {context, update} = setup(false);
  await context.updateStudent("student-id", {email: "new@example.test"});
  expect(update).toHaveBeenCalledWith(expect.objectContaining({email: "new@example.test"}));
  await context.updateStudent("student-id", {email: "old@example.test", firstName: "First"});
  expect(update).toHaveBeenCalledWith(expect.objectContaining({firstName: "First"}));
});
