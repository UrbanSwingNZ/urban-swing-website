test("the Functions emulator refuses live Stripe keys", () => {
  const previousKey = process.env.STRIPE_SECRET_KEY;
  const previousEmulator = process.env.FUNCTIONS_EMULATOR;
  process.env.STRIPE_SECRET_KEY = "sk_live_not-a-real-key";
  process.env.FUNCTIONS_EMULATOR = "true";
  try {
    const loadConfig = () => jest.isolateModules(
        () => require("../../stripe/stripe-config"),
    );
    expect(loadConfig)
        .toThrow("The Functions emulator only accepts Stripe test secret keys");
  } finally {
    process.env.STRIPE_SECRET_KEY = previousKey;
    if (previousEmulator === undefined) delete process.env.FUNCTIONS_EMULATOR;
    else process.env.FUNCTIONS_EMULATOR = previousEmulator;
  }
});
