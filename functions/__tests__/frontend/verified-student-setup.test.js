const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(
    path.join(__dirname, "../../../student-portal/js/login.js"),
    "utf8",
);

function setup({verified = true, students = [], pending = false} = {}) {
  const set = jest.fn();
  const update = jest.fn();
  const remove = jest.fn();
  const commit = jest.fn().mockResolvedValue(undefined);
  const signOut = jest.fn().mockResolvedValue(undefined);
  const pendingRef = {
    get: jest.fn().mockResolvedValue({
      exists: pending,
      data: () => ({termsAccepted: true}),
    }),
  };
  const studentCollection = {
    where: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    get: jest.fn().mockResolvedValue({size: students.length, docs: students}),
  };
  const user = {
    uid: "auth-id",
    email: "student@example.test",
    emailVerified: verified,
    reload: jest.fn().mockResolvedValue(undefined),
    getIdToken: jest.fn().mockResolvedValue("token"),
    sendEmailVerification: jest.fn().mockResolvedValue(undefined),
  };
  const firestore = Object.assign(() => ({
    collection: (name) => name === "students" ? studentCollection : {
      doc: () => name === "pendingPortalSetups" ? pendingRef : {},
    },
    batch: () => ({set, update, delete: remove, commit}),
  }), {FieldValue: {serverTimestamp: () => "timestamp"}});
  const context = vm.createContext({
    firebase: {auth: () => ({signOut}), firestore},
    document: {addEventListener: jest.fn()},
    console,
  });
  vm.runInContext(source, context);
  return {context, user, set, update, remove, commit, signOut, studentCollection};
}

describe("verified student account setup", () => {
  test("does not query or link an unverified account", async () => {
    const {context, user, set, signOut, studentCollection} = setup({verified: false});

    await expect(context.completeVerifiedStudentSetup(user)).rejects.toThrow("verify");
    expect(user.sendEmailVerification).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(studentCollection.get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  describe("registration verification", () => {
    const processors = fs.readFileSync(
        path.join(__dirname, "../../../student-portal/js/registration/processors.js"),
        "utf8",
    );

    test("existing students are sent verification before account linking", async () => {
      const sendEmailVerification = jest.fn().mockResolvedValue(undefined);
      const signOut = jest.fn().mockResolvedValue(undefined);
      const createAuthUser = jest.fn().mockResolvedValue({uid: "auth-id"});
      const set = jest.fn().mockResolvedValue(undefined);
      const context = vm.createContext({
        createAuthUser,
        firebase: {auth: () => ({currentUser: {uid: "auth-id", sendEmailVerification}, signOut})},
        window: {db: {collection: () => ({doc: () => ({set})})}},
        console,
      });

      vm.runInContext(processors, context);

      await context.processExistingIncompleteRegistration({
        email: "student@example.test",
        password: "example-password",
      });
      expect(createAuthUser).toHaveBeenCalledWith("student@example.test", "example-password");
      expect(set).toHaveBeenCalledWith({termsAccepted: true});
      expect(sendEmailVerification).toHaveBeenCalledTimes(1);
      expect(signOut).toHaveBeenCalledTimes(1);
    });

    test("surfaces verification email failure without repeating registration", async () => {
      const signOut = jest.fn().mockResolvedValue(undefined);
      const context = vm.createContext({
        firebase: {auth: () => ({
          currentUser: {uid: "auth-id", sendEmailVerification: jest.fn().mockRejectedValue(new Error("failed"))},
          signOut,
        })},
        window: {db: {collection: () => ({doc: () => ({
          set: jest.fn().mockResolvedValue(undefined),
        })})}},
        console: {error: jest.fn()},
      });
      vm.runInContext(processors, context);

      await expect(context.sendSetupVerification()).rejects.toThrow("Do not register or pay again");
      expect(signOut).toHaveBeenCalledTimes(1);
    });

    test("does not invite a second payment when account creation fails", async () => {
      const context = vm.createContext({
        checkEmailExists: jest.fn().mockResolvedValue({status: "new"}),
        checkDuplicateName: jest.fn().mockResolvedValue({hasDuplicate: false}),
        processRegistrationWithPayment: jest.fn().mockResolvedValue({success: true}),
        createAuthUser: jest.fn().mockRejectedValue(new Error("account exists")),
        console: {log: jest.fn(), error: jest.fn()},
      });
      vm.runInContext(processors, context);

      await expect(context.processNewStudentRegistration({
        email: "student@example.test",
        password: "example-password",
      })).rejects.toMatchObject({
        paymentCompleted: true,
        message: expect.stringContaining("Do not register or pay again"),
      });
    });
  });

  test("links the unique student found for the verified email", async () => {
    const student = {
      id: "student-id",
      ref: {id: "student-id"},
      data: () => ({firstName: "First", lastName: "Last"}),
    };
    const {context, user, set, update, remove, commit, studentCollection} =
      setup({students: [student], pending: true});

    await context.completeVerifiedStudentSetup(user);
    expect(user.getIdToken).toHaveBeenCalledWith(true);
    expect(studentCollection.where).toHaveBeenCalledWith("email", "==", user.email);
    expect(set).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      email: user.email,
      studentId: student.id,
      role: "student",
    }));
    expect(update).toHaveBeenCalledWith(student.ref, expect.objectContaining({
      termsAccepted: true,
    }));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  test.each([
    {label: "missing", students: []},
    {label: "ambiguous", students: [{data: () => ({})}, {data: () => ({})}]},
    {label: "deleted", students: [{data: () => ({deleted: true})}]},
  ])(
      "refuses $label student records",
      async ({students}) => {
        const {context, user, set, signOut} = setup({students});
        await expect(context.completeVerifiedStudentSetup(user)).rejects.toThrow("contact");
        expect(set).not.toHaveBeenCalled();
        expect(signOut).toHaveBeenCalledTimes(1);
      },
  );
});

describe("existing student form validation", () => {
  const validation = fs.readFileSync(
      path.join(__dirname, "../../../student-portal/js/registration/validation.js"),
      "utf8",
  );
  const baseForm = {
    firstName: "First", lastName: "Last", email: "student@example.test",
    phoneNumber: "", password: "example-password", confirmPassword: "example-password",
    over16Confirmed: true, termsAccepted: true,
  };

  function validator() {
    const showFieldError = jest.fn();
    const context = vm.createContext({
      window: {FormValidationHelpers: {
        showFieldError,
        clearAllFieldErrors: jest.fn(),
        validatePasswordStrength: () => ({isValid: true}),
        validatePasswordMatch: () => ({isValid: true}),
      }},
      getRegistrationMode: () => "existing-incomplete",
      console,
    });
    vm.runInContext(validation, context);
    return {context, showFieldError};
  }

  test("does not require private phone data for portal setup", () => {
    const {context} = validator();
    expect(context.validateFormData(baseForm)).toBe(true);
  });

  test("requires a password for portal setup", () => {
    const {context, showFieldError} = validator();
    expect(context.validateFormData({...baseForm, password: "", confirmPassword: ""})).toBe(false);
    expect(showFieldError).toHaveBeenCalledWith("password", expect.any(String));
  });
});
