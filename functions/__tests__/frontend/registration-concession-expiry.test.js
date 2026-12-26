const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(
    path.join(__dirname, "../../../student-portal/js/stripe/payment-handler.js"), "utf8",
);

async function loadOptions(packages) {
  const options = {innerHTML: "", children: [], appendChild(child) { this.children.push(child); }};
  const firstClassDate = {
    closest: () => ({style: {}}),
    setAttribute: jest.fn(),
    removeAttribute: jest.fn(),
  };
  const rates = [{id: "casual", data: () => ({
    name: "Casual Entry", price: 18, isActive: true, showOnRegistration: true,
  })}];
  const docs = packages.map((data, index) => ({id: `package-${index}`, data: () => data}));
  const errors = jest.fn();
  const context = vm.createContext({
    window: {},
    console: {log: jest.fn(), error: errors},
    setTimeout: jest.fn(),
    document: {
      addEventListener: jest.fn(),
      getElementById: (id) => id === "rate-options" ? options : firstClassDate,
      querySelector: () => firstClassDate,
      createElement: () => ({
        style: {},
        children: [],
        appendChild(child) { this.children.push(child); },
        querySelector: () => ({addEventListener: jest.fn()}),
      }),
    },
    db: {
      collection: (name) => ({
        where: () => ({
          get: async () => name === "casualRates"
            ? {empty: false, forEach: (callback) => rates.forEach(callback)}
            : {empty: false, docs: docs.filter((doc) => doc.data().showOnRegistration === true)},
        }),
      }),
    },
  });
  vm.runInContext(source, context);
  await context.loadCasualRates();
  return {options, errors};
}

test("registration displays each offered package's configured expiry", async () => {
  const {options, errors} = await loadOptions([
    {name: "Five classes", price: 75, expiryMonths: 3, isActive: true, showOnRegistration: true},
    {name: "Eight classes", price: 120, expiryMonths: 1, isActive: true, showOnRegistration: true},
  ]);
  const notices = options.children.slice(1).map((option) => option.children[0].innerHTML);

  expect(notices[0]).toContain("valid for 3 months from the date of purchase");
  expect(notices[1]).toContain("valid for 1 month from the date of purchase");
  expect(errors).not.toHaveBeenCalled();
});

test("missing expiry is reported rather than displaying a guessed duration", async () => {
  const {options, errors} = await loadOptions([
    {name: "Five classes", price: 75, isActive: true, showOnRegistration: true},
  ]);

  expect(options.children[1].children[0].innerHTML).toContain("Expiry information is unavailable");
  expect(errors).toHaveBeenCalledWith("Invalid concession expiry for package:", "package-0");
});
