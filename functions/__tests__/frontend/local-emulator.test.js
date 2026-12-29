const fs = require("fs");
const path = require("path");
const vm = require("vm");

/**
 * Load browser configuration with simulated Firebase services.
 * @param {string} hostname Browser hostname.
 * @return {object} Configuration context and mock services.
 */
function loadConfig(hostname, port = "5607") {
  const auth = {
    useEmulator: jest.fn(), setPersistence: jest.fn(() => Promise.resolve()),
  };
  const firestore = {useEmulator: jest.fn()};
  const functions = {useEmulator: jest.fn()};
  const app = {functions: () => functions};
  const authFactory = () => auth;
  authFactory.Auth = {Persistence: {LOCAL: "local"}};
  const firebase = {
    initializeApp: jest.fn(() => app),
    auth: authFactory,
    firestore: () => firestore,
    functions: true,
    app: () => app,
  };
  const context = vm.createContext({
    firebase,
    window: {location: {hostname, port}, addEventListener: jest.fn()},
    document: {
      createElement: jest.fn(() => ({})), head: {appendChild: jest.fn()},
    },
    console: {log: jest.fn(), error: jest.fn()},
  });
  const files = ["firebase-config.js", "api-config.js", "stripe-config.js"];
  for (const file of files) {
    const source = fs.readFileSync(
        path.join(__dirname, "../../../config", file), "utf8");
    vm.runInContext(source, context);
  }
  return {context, firebase, auth, firestore, functions};
}

test.each(["localhost", "127.0.0.1"])("routes %s to local demo services", (
    hostname,
) => {
  const {context, firebase, auth, firestore, functions} = loadConfig(hostname);
  const projectId = firebase.initializeApp.mock.calls[0][0].projectId;
  expect(projectId).toBe("demo-urban-swing-test");
  expect(auth.useEmulator).toHaveBeenCalledWith("http://127.0.0.1:9099");
  expect(firestore.useEmulator).toHaveBeenCalledWith("127.0.0.1", 8080);
  expect(functions.useEmulator).toHaveBeenCalledWith("127.0.0.1", 5001);
  expect(context.document.head.appendChild).toHaveBeenCalledWith(
      expect.objectContaining({
        httpEquiv: "Content-Security-Policy",
        content: expect.stringContaining("connect-src"),
      }),
  );
  for (const endpoint of Object.values(context.window.API_CONFIG)) {
    const localBase = "http://127.0.0.1:5001/demo-urban-swing-test/us-central1/";
    expect(endpoint.startsWith(localBase)).toBe(true);
  }
  const stripeKey = vm.runInContext("stripeConfig.publishableKey", context);
  expect(stripeKey).toMatch(/^pk_test_/);
});

test.each([
  ["urbanswing.co.nz", ""],
  ["127.0.0.1", "5500"],
  ["localhost", "5500"],
])("routes %s:%s to production services", (hostname, port) => {
  const {context, firebase, auth, firestore, functions} =
    loadConfig(hostname, port);
  const projectId = firebase.initializeApp.mock.calls[0][0].projectId;
  expect(projectId).toBe("directed-curve-447204-j4");
  expect(auth.useEmulator).not.toHaveBeenCalled();
  expect(firestore.useEmulator).not.toHaveBeenCalled();
  expect(functions.useEmulator).not.toHaveBeenCalled();
  expect(context.document.head.appendChild).not.toHaveBeenCalled();
  expect(context.window.API_CONFIG.STUDENT_REGISTRATION_PAYMENT).toBe(
      "https://us-central1-directed-curve-447204-j4.cloudfunctions.net/createStudentWithPayment",
  );
  const stripeKey = vm.runInContext("stripeConfig.publishableKey", context);
  expect(stripeKey).toMatch(/^pk_live_/);
  expect(context.window.LOCAL_PRODUCTION_TESTING).toBe(port === "5500");
});
