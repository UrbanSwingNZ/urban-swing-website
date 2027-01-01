const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(
    path.join(__dirname, "../../../student-portal/profile/profile.js"), "utf8",
).replace(/^import .*;\r?\n/gm, "");

function setup() {
  const values = {
    firstName: "First", lastName: "Last", email: "new@example.test",
    phoneNumber: "123", pronouns: "", "email-current-password": "correct-password",
  };
  const elements = {};
  const document = {
    addEventListener: jest.fn(),
    getElementById: (id) => {
      if (!elements[id]) elements[id] = {value: values[id] || "", checked: false, style: {}};
      return elements[id];
    },
  };
  const user = {
    email: "old@example.test",
    reauthenticateWithCredential: jest.fn().mockResolvedValue(undefined),
    getIdToken: jest.fn().mockResolvedValue("token"),
    verifyBeforeUpdateEmail: jest.fn().mockResolvedValue(undefined),
  };
  const update = jest.fn().mockResolvedValue(undefined);
  const callable = jest.fn().mockResolvedValue({data: {synchronized: false}});
  const showSnackbar = jest.fn();
  const auth = Object.assign(() => ({currentUser: user}), {
    EmailAuthProvider: {credential: jest.fn().mockReturnValue("credential")},
  });
  const context = vm.createContext({
    document,
    window: {
      addEventListener: jest.fn(),
      db: {collection: () => ({doc: () => ({update})})},
      functions: {httpsCallable: jest.fn().mockReturnValue(callable)},
    },
    firebase: {auth},
    isValidEmail: () => true,
    generateAuditLog: jest.fn().mockReturnValue([]),
    appendAuditLog: (notes) => notes,
    showLoading: jest.fn(),
    showSnackbar,
    console: {log: jest.fn(), error: jest.fn()},
  });
  vm.runInContext(source, context);
  vm.runInContext(`
    currentStudentId = 'student-id';
    currentStudent = {firstName: 'First', lastName: 'Last', email: 'old@example.test',
      phoneNumber: '123', pronouns: '', emailConsent: false};
    originalData = {...currentStudent};
    loadProfileData = () => {};
    updateButtonStates = () => {};
  `, context);
  return {context, user, update, callable, showSnackbar, elements};
}

test("requests verification without writing the new email to the student record", async () => {
  const {context, user, update, callable, showSnackbar} = setup();
  await context.handleFormSubmit({preventDefault: jest.fn()});
  expect(user.reauthenticateWithCredential).toHaveBeenCalledWith("credential");
  expect(callable).toHaveBeenCalledWith({proposedEmail: "new@example.test"});
  expect(update).toHaveBeenCalledWith(expect.objectContaining({email: "old@example.test"}));
  expect(user.verifyBeforeUpdateEmail).toHaveBeenCalledWith("new@example.test");
  expect(showSnackbar).toHaveBeenCalledWith(expect.stringContaining("confirmation link"), "success", 10000);
});

test("an incorrect password prevents any profile or email change", async () => {
  const {context, user, update, callable, showSnackbar} = setup();
  user.reauthenticateWithCredential.mockRejectedValue({code: "auth/wrong-password"});
  await context.handleFormSubmit({preventDefault: jest.fn()});
  expect(callable).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  expect(user.verifyBeforeUpdateEmail).not.toHaveBeenCalled();
  expect(showSnackbar).toHaveBeenCalledWith("Your current password is incorrect.", "error", 10000);
});

test("reports when profile fields were saved but sending the email failed", async () => {
  const {context, user, update, showSnackbar} = setup();
  user.verifyBeforeUpdateEmail.mockRejectedValue({code: "auth/network-request-failed"});
  await context.handleFormSubmit({preventDefault: jest.fn()});
  expect(update).toHaveBeenCalledWith(expect.objectContaining({email: "old@example.test"}));
  expect(showSnackbar).toHaveBeenCalledWith(
      expect.stringContaining("other profile changes were saved"), "error", 10000,
  );
});
