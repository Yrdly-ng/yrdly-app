const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { clsx } = require("clsx");
const { twMerge } = require("tailwind-merge");

// Render the real phone navigation with simple stand-ins for links and icons.
function renderNav(props) {
  const source = ts.transpileModule(readFileSync("src/components/layout/BottomNav.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const loaded = { exports: {} };
  const icon = (name) => () => React.createElement("svg", { "data-icon": name });
  const dependency = (name) => {
    if (name === "react" || name === "react/jsx-runtime") return require(name);
    if (name === "next/link") return { __esModule: true, default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children) };
    if (name === "@phosphor-icons/react") return { PencilSimple: icon("pencil") };
    if (name === "@/lib/shared/utils") return { cn: (...args) => twMerge(clsx(args)) };
    throw new Error(`unexpected import ${name}`);
  };
  new Function("require", "module", "exports", source)(dependency, loaded, loaded.exports);
  return { markup: renderToStaticMarkup(React.createElement(loaded.exports.BottomNav, props)), clearance: loaded.exports.BOTTOM_NAV_CLEARANCE };
}

const navItems = ["home", "explore", "messages", "profile"].map((name) => ({
  href: `/${name}`,
  label: name[0].toUpperCase() + name.slice(1),
  icon: () => React.createElement("svg", { "data-icon": name }),
}));

test("phone nav is a floating pill of four tabs with a separate, labelled Post button", () => {
  let posted = 0;
  const { markup } = renderNav({ navItems, pathname: "/explore", onCreateMenu: () => posted++, unreadMessages: 3 });
  const nav = markup.match(/<nav aria-label="Main navigation" class="([^"]+)">([\s\S]*?)<\/nav>/);
  assert.ok(nav, "main navigation landmark");
  assert.match(nav[1], /rounded-full/);
  assert.match(nav[1], /h-16/);
  assert.doesNotMatch(nav[1], /backdrop-blur/);
  assert.deepEqual([...nav[2].matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ["/home", "/explore", "/messages", "/profile"]);
  assert.match(nav[2], /href="\/explore" aria-current="page"/);
  assert.match(nav[2], /aria-label="Messages, 3 unread"/);
  // Post sits outside the pill, is 64px round and keeps a visible label.
  const after = markup.slice(markup.indexOf("</nav>"));
  assert.match(after, /<button type="button" aria-label="Post: create a post, listing, event or safety alert" class="[^"]*h-16 w-16[^"]*rounded-full/);
  assert.match(after, />Post<\/span>/);
  // Readable in dark mode: dark ink on the light green.
  assert.match(after, /dark:text-\[#062B12\]/);
  // The whole bar is a phone pattern; desktop keeps its sidebar.
  assert.match(markup, /^<div class="[^"]*fixed[^"]*lg:hidden/);
});

test("pages and the offline banner leave room for the floating bar", () => {
  const { clearance } = renderNav({ navItems, pathname: "/home" });
  assert.equal(clearance, "calc(max(env(safe-area-inset-bottom), 12px) + 80px)");
  const layout = readFileSync("src/components/layout/MainLayout.tsx", "utf8");
  assert.equal((layout.match(/pb-\[calc\(max\(env\(safe-area-inset-bottom\),12px\)\+80px\)\]/g) || []).length, 2);
  assert.doesNotMatch(layout, /pb-24 lg:pb-4|p-0 pb-20 lg:pb-0/);
  const offline = readFileSync("src/components/providers/OfflineStatus.tsx", "utf8");
  assert.doesNotMatch(offline, /fixed bottom-20/);
  assert.match(offline, /bottom-\[calc\(max\(env\(safe-area-inset-bottom\),12px\)\+76px\)\]/);
});
