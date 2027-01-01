const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "../../..");
const source = fs.readFileSync(
    path.join(root, "student-portal/account-action/account-action.js"), "utf8",
).replace(/^import .*;\r?\n/gm, "");
const validators = fs.readFileSync(
    path.join(root, "js/utils/form-validation-helpers.js"), "utf8",
).replace(/^export /gm, "");

async function setup(mode, auth, code = "local-code") {
  const elements = {};
  const document = {
    getElementById: (id) => {
      if (!elements[id]) {
        elements[id] = {
          textContent: "",
          hidden: true,
          disabled: false,
          value: "",
          classList: {toggle: jest.fn()},
          addEventListener: jest.fn(),
          reset: jest.fn(),
        };
      }
      return elements[id];
    },
  };
  document.getElementById("new-password");
  document.getElementById("confirm-password");
  const context = vm.createContext({
    window: {location: {search: `?mode=${mode}&oobCode=${code}`}, auth},
    document,
    URLSearchParams,
    console: {error: jest.fn()},
  });
  vm.runInContext(validators, context);
  vm.runInContext(source, context);
  await new Promise((resolve) => setImmediate(resolve));
  return {context, elements};
}

test("verification requires a click and reports completion", async () => {
  const auth = {
    checkActionCode: jest.fn().mockResolvedValue({
      operation: "VERIFY_EMAIL", data: {email: "student@local.test"},
    }),
    applyActionCode: jest.fn().mockResolvedValue(undefined),
  };
  const {context, elements} = await setup("verifyEmail", auth);

  expect(auth.checkActionCode).toHaveBeenCalledWith("local-code");
  expect(auth.applyActionCode).not.toHaveBeenCalled();
  expect(elements["confirm-button"].hidden).toBe(false);
  expect(elements["account-email"].textContent).toBe("student@local.test");
  await context.confirmAccountAction();
  expect(auth.applyActionCode).toHaveBeenCalledWith("local-code");
  expect(elements["action-title"].textContent).toBe("Email verified");
  expect(elements["portal-link"].hidden).toBe(false);
});

test("verified email changes require confirmation and direct the user to sign in", async () => {
  const auth = {
    checkActionCode: jest.fn().mockResolvedValue({
      operation: "VERIFY_AND_CHANGE_EMAIL",
      data: {email: "new@local.test", previousEmail: "old@local.test"},
    }),
    applyActionCode: jest.fn().mockResolvedValue(undefined),
  };
  const {context, elements} = await setup("verifyAndChangeEmail", auth);
  expect(elements["account-email"].textContent).toBe("new@local.test");
  expect(auth.applyActionCode).not.toHaveBeenCalled();
  await context.confirmAccountAction();
  expect(auth.applyActionCode).toHaveBeenCalledWith("local-code");
  expect(elements["action-description"].textContent).toContain("Sign in");
});

test("a mismatched or expired action code does not execute", async () => {
  const auth = {
    checkActionCode: jest.fn().mockResolvedValue({operation: "RECOVER_EMAIL"}),
    applyActionCode: jest.fn(),
  };
  const mismatch = await setup("verifyEmail", auth);
  expect(mismatch.elements["confirm-button"].hidden).toBe(true);
  expect(mismatch.elements["action-message"].textContent).toContain("wrong");

  auth.checkActionCode.mockRejectedValue({code: "auth/expired-action-code"});
  const expired = await setup("verifyEmail", auth);
  expect(expired.elements["action-message"].textContent).toContain("expired");
  expect(auth.applyActionCode).not.toHaveBeenCalled();
});

test("password reset validates input before updating the password", async () => {
  const auth = {
    verifyPasswordResetCode: jest.fn().mockResolvedValue("student@local.test"),
    confirmPasswordReset: jest.fn().mockResolvedValue(undefined),
  };
  const {context, elements} = await setup("resetPassword", auth);
  const submit = {preventDefault: jest.fn()};
  elements["new-password"].value = "short";
  elements["confirm-password"].value = "short";
  await context.resetPassword(submit);
  expect(auth.confirmPasswordReset).not.toHaveBeenCalled();
  expect(elements["action-message"].textContent).toContain("8 characters");

  elements["new-password"].value = "ValidPassword123";
  elements["confirm-password"].value = "DifferentPassword123";
  await context.resetPassword(submit);
  expect(auth.confirmPasswordReset).not.toHaveBeenCalled();

  elements["confirm-password"].value = "ValidPassword123";
  await context.resetPassword(submit);
  expect(auth.confirmPasswordReset).toHaveBeenCalledWith("local-code", "ValidPassword123");
  expect(elements["reset-form"].reset).toHaveBeenCalled();
  expect(elements["action-title"].textContent).toBe("Password reset");
});

test("email recovery restores the address and offers a password reset", async () => {
  const email = "original@local.test";
  const auth = {
    checkActionCode: jest.fn().mockResolvedValue({
      operation: "RECOVER_EMAIL", data: {email},
    }),
    applyActionCode: jest.fn().mockResolvedValue(undefined),
    sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
  };
  const {context, elements} = await setup("recoverEmail", auth);
  expect(elements["account-email"].textContent).toBe(email);
  await context.confirmAccountAction();
  expect(auth.applyActionCode).toHaveBeenCalledWith("local-code");
  expect(elements["recovery-reset-button"].hidden).toBe(false);
  await context.sendRecoveryReset();
  expect(auth.sendPasswordResetEmail).toHaveBeenCalledWith(email);
  expect(elements["action-message"].textContent).toContain("sent");
});

test("action failures are shown and the user can retry", async () => {
  const auth = {
    checkActionCode: jest.fn().mockResolvedValue({
      operation: "VERIFY_EMAIL", data: {email: "student@local.test"},
    }),
    applyActionCode: jest.fn().mockRejectedValue({code: "auth/network-request-failed"}),
  };
  const {context, elements} = await setup("verifyEmail", auth);
  await context.confirmAccountAction();
  expect(elements["action-message"].textContent).toContain("connection");
  expect(elements["confirm-button"].hidden).toBe(false);
  expect(elements["confirm-button"].disabled).toBe(false);
});

test("a missing or unsupported action is not executed", async () => {
  const auth = {checkActionCode: jest.fn(), applyActionCode: jest.fn()};
  const unsupported = await setup("otherAction", auth);
  expect(unsupported.elements["action-description"].textContent).toContain("not supported");
  const missing = await setup("verifyEmail", auth, "");
  expect(missing.elements["confirm-button"].hidden).toBe(true);
  expect(auth.checkActionCode).not.toHaveBeenCalled();
  expect(auth.applyActionCode).not.toHaveBeenCalled();
});
