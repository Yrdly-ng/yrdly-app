const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const buyer = "00000000-0000-4000-8000-000000000002";
const transaction = "00000000-0000-4000-8000-000000000004";

function loadRoute(options = {}) {
  const calls = [];
  const evidenceRows = options.evidenceRows || [{
    transaction_id: transaction,
    buyer_id: buyer,
    receipt_confirmed_at: "2026-11-29T08:00:00.000Z",
  }];
  const transactionRows = options.transactionRows || [{
    id: transaction,
    buyer_id: buyer,
    item_type: "catalog_item",
    amount: 2500,
    payment_provider: "payluk",
    payluk_escrow_id: "escrow-1",
    payluk_tx_ref: "token-1",
  }];
  const supabaseAdmin = {
    from(table) {
      const filters = {};
      const query = {
        select() { return query; },
        eq(key, value) { filters[key] = value; return query; },
        not(key, operator, value) { filters[`not:${key}`] = [operator, value]; return query; },
        is(key, value) { filters[`is:${key}`] = value; return query; },
        limit(value) { filters.limit = value; return query; },
        in(key, value) { filters[key] = value; return query; },
        maybeSingle() {
          return Promise.resolve({
            data: table === "sales_campaigns" ? { id: "campaign-1" } : null,
            error: null,
          });
        },
        then(resolve, reject) {
          calls.push({ table, filters });
          const data = table === "campaign_sale_evidence"
            ? evidenceRows
            : table === "escrow_transactions" ? transactionRows : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const finishes = [];
  const providerCalls = [];
  const mocks = {
    "@/lib/supabase/supabase-admin": { supabaseAdmin },
    "@/lib/payments/payluk-service": {
      PaylukService: {
        verifyEscrow: async (token) => {
          providerCalls.push(token);
          return options.remote || {
            id: "escrow-1",
            status: "COMPLETED",
            state: "CLOSED",
            completedAt: "2026-11-29T08:10:00.000Z",
            amount: 2500,
          };
        },
      },
    },
    "@/lib/campaigns/order-evidence": {
      finishCampaignReceipt: async (...args) => {
        finishes.push(args);
        return options.finishResult === undefined ? true : options.finishResult;
      },
    },
  };
  const filename = path.resolve("src/app/api/cron/reconcile-campaign-sales/route.ts");
  const module = { exports: {} };
  const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(output, {
    module,
    exports: module.exports,
    require(id) {
      if (mocks[id]) return mocks[id];
      if (id === "next/server") return { NextRequest: Request, NextResponse: { json: Response.json } };
      throw new Error(`Unexpected dependency: ${id}`);
    },
    process: { env: { CRON_SECRET: "fixture-cron-secret" } },
    console: { error() {} },
    Request,
    Response,
    Map,
  }, { filename });
  return { handler: module.exports.GET, calls, finishes, providerCalls };
}

test("campaign receipt cron only finalizes verified buyer-confirmed receipts", async () => {
  const h = loadRoute();
  const response = await h.handler(new Request("https://yrdly.invalid/cron", {
    headers: { authorization: "Bearer fixture-cron-secret" },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { recovered: 1, pending: 0, checked: 1 });
  assert.deepEqual(h.providerCalls, ["token-1"]);
  assert.equal(h.finishes.length, 1);
  assert.deepEqual(h.finishes[0], [
    transaction, buyer, "escrow-1",
    { id: "escrow-1", status: "COMPLETED", state: "CLOSED", completedAt: "2026-11-29T08:10:00.000Z", amount: 2500 },
    2500,
  ]);
  assert.equal(h.calls.some((call) => call.table === "campaign_sale_evidence" &&
    call.filters["not:receipt_confirmed_at"]?.[0] === "is" &&
    call.filters["is:completed_at"] === null), true);
});

test("campaign receipt cron does not finalize a provider escrow that is not completed", async () => {
  const h = loadRoute({ remote: { id: "escrow-1", status: "ONGOING", state: "OPEN" }, finishResult: false });
  const response = await h.handler(new Request("https://yrdly.invalid/cron", {
    headers: { authorization: "Bearer fixture-cron-secret" },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { recovered: 0, pending: 1, checked: 1 });
  assert.equal(h.finishes.length, 1);
});

test("campaign receipt cron rejects unauthenticated requests", async () => {
  const h = loadRoute();
  const response = await h.handler(new Request("https://yrdly.invalid/cron"));
  assert.equal(response.status, 401);
  assert.equal(h.calls.length, 0);
});
