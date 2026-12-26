const fs = require("fs");
const path = require("path");
const vm = require("vm");

const html = fs.readFileSync(path.join(__dirname, "../../../pages/classes.html"), "utf8");
const pricingScript = html.match(/<script>\s*(\/\/ Load pricing from Firestore[\s\S]*?)<\/script>/)[1];

function makeElement(tagName) {
  return {
    tagName,
    textContent: "",
    innerHTML: "",
    children: [],
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); },
    replaceChildren(...children) { this.children = children; },
  };
}

async function loadPage(packages, failure = null) {
  const elements = {
    "casual-rate-price": makeElement("td"),
    "student-rate-price": makeElement("td"),
    "concession-pricing": makeElement("tbody"),
  };
  const rates = [
    {name: "Casual Entry", price: 18, isActive: true},
    {name: "Casual Entry (Student)", price: 15, isActive: true},
  ];
  const collection = jest.fn((name) => {
    let data = name === "casualRates" ? rates : packages;
    return {
      where: jest.fn(function(field, operator, value) {
        data = data.filter((item) => item[field] === value);
        return this;
      }),
      orderBy: jest.fn(function() { return this; }),
      get: jest.fn(async () => {
        if (failure && name === "concessionPackages") throw failure;
        return {forEach: (callback) => data.forEach((item) => callback({data: () => item}))};
      }),
    };
  });
  const context = vm.createContext({
    firebase: {firestore: () => ({collection})},
    document: {
      readyState: "loading",
      addEventListener: jest.fn(),
      getElementById: (id) => elements[id],
      createElement: makeElement,
    },
    console: {error: jest.fn()},
  });
  vm.runInContext(pricingScript, context);
  await context.loadPricing();
  return elements;
}

describe("public concession pricing", () => {
  test("lists active non-promo packages with their own prices and expiry", async () => {
    const elements = await loadPage([
      {name: "Eight classes", numberOfClasses: 8, price: 120.5, expiryMonths: 9, isActive: true, isPromo: false},
      {name: "Five classes", numberOfClasses: 5, price: 75, expiryMonths: 1, isActive: true},
      {name: "Promo", numberOfClasses: 3, price: 30, isActive: true, isPromo: true},
      {name: "Old ten classes", numberOfClasses: 10, price: 140, isActive: false},
    ]);

    const rows = elements["concession-pricing"].children;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.children[0].textContent)).toEqual(["Five classes", "Eight classes"]);
    expect(rows.map((row) => row.children[1].textContent)).toEqual(["$75.00", "$120.50"]);
    expect(rows[0].children[0].children[1].textContent).toBe("Valid for 1 month");
    expect(rows[1].children[0].children[1].textContent).toBe("Valid for 9 months");
    expect(elements["casual-rate-price"].textContent).toBe("$ 18");
    expect(elements["student-rate-price"].textContent).toBe("$ 15");
  });

  test("shows an empty state when no active non-promo packages exist", async () => {
    const elements = await loadPage([
      {name: "Promo", isActive: true, isPromo: true},
      {name: "Old", isActive: false, isPromo: false},
    ]);

    expect(elements["concession-pricing"].children[0].children[0].textContent)
        .toBe("No concession packages currently available.");
  });

  test("shows an error when concession pricing cannot be loaded", async () => {
    const elements = await loadPage([], new Error("Firestore unavailable"));

    expect(elements["concession-pricing"].innerHTML).toContain("Error loading prices");
  });
});
