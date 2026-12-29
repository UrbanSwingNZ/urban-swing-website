const mockSendMail = jest.fn();
const mockCollection = jest.fn();
const mockLogger = {info: jest.fn(), error: jest.fn(), warn: jest.fn()};

jest.mock("firebase-functions/v2/firestore", () => ({
  onDocumentCreated: (options, handler) => handler,
}));
jest.mock("firebase-functions/v2/https", () => ({
  onCall: (options, handler) => handler,
}));
jest.mock("firebase-functions/v2/scheduler", () => ({
  onSchedule: (options, handler) => handler,
}));
jest.mock("firebase-functions/params", () => ({
  defineSecret: () => ({value: () => "test-secret"}),
}));
jest.mock("firebase-functions/logger", () => mockLogger);
jest.mock("firebase-admin", () => ({
  firestore: () => ({collection: mockCollection}),
}));
jest.mock("nodemailer", () => ({
  createTransport: jest.fn(() => ({sendMail: mockSendMail})),
}));

const {sendNewStudentEmail} = require("../../email-notifications");

const student = {
  firstName: "Test",
  lastName: "Student",
  email: "student@unit-test.invalid",
  emailConsent: true,
};

function snapshot(items) {
  return {
    size: items.length,
    forEach: (callback) => items.forEach((item, index) => callback({
      id: `package-${index}`,
      data: () => item,
    })),
  };
}

async function sendRegistrationEmails(packages) {
  mockCollection.mockImplementation((name) => {
    if (name === "casualRates") {
      return {get: async () => snapshot([
        {name: "Casual Entry", price: 18, isActive: true},
        {name: "Casual Entry (Student)", price: 15, isActive: true},
      ])};
    }
    if (name === "concessionPackages") {
      return {get: async () => snapshot(packages)};
    }
    if (name === "users") {
      return {where: () => ({limit: () => ({get: async () => ({empty: true})})})};
    }
    throw new Error(`Unexpected collection: ${name}`);
  });
  await sendNewStudentEmail({
    data: {data: () => student},
    params: {studentId: "test-student"},
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSendMail.mockResolvedValue({});
});

test("emulator logs registration emails without creating an SMTP transport", async () => {
  const previous = process.env.FUNCTIONS_EMULATOR;
  process.env.FUNCTIONS_EMULATOR = "true";
  try {
    await sendRegistrationEmails([
      {name: "Five classes", numberOfClasses: 5, price: 75, expiryMonths: 3, isActive: true},
    ]);
    expect(require("nodemailer").createTransport).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(mockLogger.info).toHaveBeenCalledWith("LOCAL TEST EMAIL (not sent)", expect.objectContaining({
      to: student.email,
      subject: "Welcome to Urban Swing!",
    }));
  } finally {
    if (previous === undefined) delete process.env.FUNCTIONS_EMULATOR;
    else process.env.FUNCTIONS_EMULATOR = previous;
  }
});

test("both emails show active non-promo package prices, expiry and savings", async () => {
  await sendRegistrationEmails([
    {name: "Eight & more", numberOfClasses: 8, price: 120.5, expiryMonths: 3, isActive: true},
    {name: "Five classes", numberOfClasses: 5, price: 95, expiryMonths: 1, isActive: true, isPromo: false},
    {name: "Promo package", numberOfClasses: 2, price: 10, expiryMonths: 1, isActive: true, isPromo: true},
    {name: "Old ten classes", numberOfClasses: 10, price: 100, expiryMonths: 9, isActive: false},
  ]);

  expect(mockSendMail).toHaveBeenCalledTimes(2);
  for (const [email] of mockSendMail.mock.calls) {
    expect(email.html).toContain("Eight &amp; more");
    expect(email.html).toContain("<strong>$120.50</strong>");
    expect(email.html).toContain("Save $23.50!");
    expect(email.text).toContain("Eight & more: $120.50 (Save $23.50!) - valid for 3 months from purchase");
    expect(email.html).toContain("valid for 1 month from purchase");
    expect(email.text).toContain("Five classes: $95.00 - valid for 1 month from purchase");
    expect(email.text.indexOf("Five classes:")).toBeLessThan(email.text.indexOf("Eight & more:"));
    expect(email.html).not.toContain("Promo package");
    expect(email.text).not.toContain("Old ten classes");
    expect(email.text).not.toContain("Save $-");
  }
});

test("sends registration emails when no concession packages are active", async () => {
  await sendRegistrationEmails([
    {name: "Promo", numberOfClasses: 5, price: 40, expiryMonths: 3, isActive: true, isPromo: true},
  ]);

  expect(mockSendMail).toHaveBeenCalledTimes(2);
  expect(mockSendMail.mock.calls[0][0].text).not.toContain("Promo");
  expect(mockSendMail.mock.calls[1][0].text).not.toContain("10 Class Concession");
});
