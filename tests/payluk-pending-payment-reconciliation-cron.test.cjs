const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const tx = {
  id: "tx-1", buyer_id: "buyer-1", seller_id: "seller-1", item_id: "item-1",
  item_type: "catalog_item", amount: 1200, total_amount: 1200, status: "pending",
  payment_provider: "payluk", payluk_tx_ref: "token-1", payluk_escrow_id: "escrow-1",
};

function loadRoute(options = {}) {
  const mutations = [];
  const providerCalls = [];
  const notifications = [];
  const rows = options.rows === undefined ? [tx] : options.rows;
  const supabaseAdmin = {
    from(table) {
      const query = {
        select() { return query; },
        eq() { return query; },
        in() { return query; },
        not() { return query; },
        gte() { return query; },
        order() { return query; },
        limit() { return query; },
        maybeSingle() {
          return Promise.resolve({ data: table === "users" ? { name: "Buyer" } : { title: "Item" }, error: null });
        },
        then(resolve, reject) {
          return Promise.resolve({ data: table === "escrow_transactions" ? rows : [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const mocks = {
    "@/lib/supabase/supabase-admin": { supabaseAdmin },
    "@/lib/payments/payment-state": { paylukAmountsMatch: () => true },
    "@/lib/payments/payluk-service": {
      PaylukService: {
        verifyEscrow: async (token) => {
          providerCalls.push(token);
          return options.escrow || {
            environment: "live", id: "escrow-1", paymentToken: "token-1",
            amount: 1200, status: "ONGOING", state: "OPENED",
          };
        },
      },
    },
    "@/lib/payments/escrow-payment": {
      applyEscrowPayment: async (...args) => {
        mutations.push(args);
        return options.applied === undefined ? true : options.applied;
      },
    },
    "@/lib/notifications/server-notification-service": {
      NotificationService: {
        createNotification: async (payload) => { notifications.push(payload); },
      },
    },
  };
  const filename = path.resolve("src/app/api/cron/reconcile-payluk-payments/route.ts");
  const module = { exports: {} };
  const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(output, {
    module, exports: module.exports,
    require(id) {
      if (mocks[id]) return mocks[id];
      if (id === "next/server") return { NextRequest: Request, NextResponse: { json: Response.json } };
      throw new Error(`Unexpected dependency: ${id}`);
    },
    process: { env: { CRON_SECRET: "test-cron" } },
    console: { error() {}, warn() {} },
    Request, Response, Promise, Date, Math, Number, String,
  }, { filename });
  return { handler: module.exports.GET, mutations, providerCalls, notifications };
}

const authorized = () => new Request("https://yrdly.test/cron", { headers: { authorization: "Bearer test-cron" } });

test("recovers only a verified live funded escrow and sends notifications after applying", async () => {
  const h = loadRoute();
  const response = await h.handler(authorized());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { checked: 1, recovered: 1, stillPending: 0 });
  assert.deepEqual(h.providerCalls, ["token-1"]);
  assert.deepEqual(h.mutations, [["tx-1", "payluk", "escrow-1"]]);
  assert.equal(h.notifications.length, 2);
});

test("does not apply payment while provider escrow is awaiting funding", async () => {
  const h = loadRoute({ escrow: { environment: "live", id: "escrow-1", paymentToken: "token-1", amount: 1200, status: "PENDING", state: "AWAITING_PAYMENT" } });
  const response = await h.handler(authorized());
  assert.deepEqual(await response.json(), { checked: 1, recovered: 0, stillPending: 1 });
  assert.equal(h.mutations.length, 0);
  assert.equal(h.notifications.length, 0);
});

test("rejects provider identity, environment or amount mismatch without mutation", async () => {
  const h = loadRoute({ escrow: { environment: "test", id: "wrong", paymentToken: "token-1", amount: 1200, status: "ONGOING" } });
  const response = await h.handler(authorized());
  assert.deepEqual(await response.json(), { checked: 1, recovered: 0, stillPending: 1 });
  assert.equal(h.mutations.length, 0);
});

test("rejects unauthenticated cron calls before querying or changing records", async () => {
  const h = loadRoute();
  const response = await h.handler(new Request("https://yrdly.test/cron"));
  assert.equal(response.status, 401);
  assert.equal(h.providerCalls.length, 0);
  assert.equal(h.mutations.length, 0);
});
