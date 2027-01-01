const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(
    path.join(__dirname, "../../../student-portal/js/login.js"), "utf8",
);

function setup() {
  const elements = {
    loginEmail: {value: "student@example.test"},
    loginPassword: {value: "password"},
    "login-error": {textContent: ""},
    loginSubmit: {disabled: false, innerHTML: "", textContent: ""},
  };
  const user = {
    uid: "user-id",
    email: "student@example.test",
    getIdToken: jest.fn().mockResolvedValue("token"),
    sendEmailVerification: jest.fn().mockResolvedValue(undefined),
  };
  const signOut = jest.fn().mockResolvedValue(undefined);
  const callable = jest.fn().mockResolvedValue({data: {synchronized: true}});
  const context = vm.createContext({
    document: {
      addEventListener: jest.fn(),
      getElementById: (id) => elements[id],
    },
    window: {location: {href: ""}, functions: {httpsCallable: () => callable}},
    firebase: {
      auth: () => ({
        signInWithEmailAndPassword: jest.fn().mockResolvedValue({user}),
        signOut,
      }),
      firestore: () => ({
        collection: () => ({doc: () => ({
          get: async () => ({
            exists: true,
            data: () => ({role: "student", email: "old@example.test"}),
          }),
        })}),
      }),
    },
    ICONS: {LOADING: "loading"},
    console: {log: jest.fn(), error: jest.fn()},
  });
  vm.runInContext(source, context);
  return {context, elements, user, signOut, callable};
}

test("reconciles the student account before redirecting", async () => {
  const {context, user, callable} = setup();
  await context.handleLogin();
  expect(user.getIdToken).toHaveBeenCalledWith(true);
  expect(callable).toHaveBeenCalled();
  expect(context.window.location.href).toBe("dashboard/index.html");
});

test("does not enter the portal when reconciliation fails", async () => {
  const {context, elements, callable, signOut} = setup();
  callable.mockRejectedValue({
    code: "functions/failed-precondition", message: "Please contact Urban Swing.",
  });
  await context.handleLogin();
  expect(signOut).toHaveBeenCalled();
  expect(context.window.location.href).toBe("");
  expect(elements["login-error"].textContent).toContain("contact Urban Swing");
});

test("sends verification before retrying an unverified restored address", async () => {
  const {context, elements, user, callable, signOut} = setup();
  callable.mockRejectedValue({
    code: "functions/failed-precondition", details: {reason: "email-not-verified"},
  });
  await context.handleLogin();
  expect(user.sendEmailVerification).toHaveBeenCalled();
  expect(signOut).toHaveBeenCalled();
  expect(elements["login-error"].textContent).toContain("verify your restored address");
  expect(context.window.location.href).toBe("");
});
