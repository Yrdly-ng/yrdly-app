const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");

const screen = readFileSync("src/components/messages/ConversationScreen.tsx", "utf8");
const composer = screen.slice(screen.indexOf("<form onSubmit={handleSend}"), screen.indexOf("</form>"));

function loadViewportHelper() {
  const source = ts.transpileModule(readFileSync("src/hooks/use-keyboard-viewport.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const loaded = { exports: {} };
  new Function("require", "module", "exports", source)(() => ({ useEffect() {}, useState() {} }), loaded, loaded.exports);
  return loaded.exports;
}

test("a keyboard is recognised from the visible area, pinch-zoom and browser chrome are not", () => {
  const { readKeyboardViewport } = loadViewportHelper();
  // iPhone: 844 tall page, keyboard leaves 410 visible and the screen is panned down.
  assert.deepEqual(readKeyboardViewport(844, { height: 410, offsetTop: 434, scale: 1 }),
    { open: true, height: 410, offsetTop: 434 });
  // Nothing covering the page.
  assert.equal(readKeyboardViewport(844, { height: 844, offsetTop: 0, scale: 1 }).open, false);
  // The address bar collapsing moves the height by tens of pixels, not a keyboard.
  assert.equal(readKeyboardViewport(844, { height: 790, offsetTop: 0, scale: 1 }).open, false);
  // Pinch-zoom shrinks the visual viewport too.
  assert.equal(readKeyboardViewport(844, { height: 400, offsetTop: 0, scale: 2 }).open, false);
  // Rounds and never goes negative.
  assert.deepEqual(readKeyboardViewport(844, { height: 409.6, offsetTop: -3, scale: 1 }),
    { open: true, height: 410, offsetTop: 0 });
});

test("the chat is sized to the space above the keyboard instead of sliding up", () => {
  assert.match(screen, /const keyboard = useKeyboardViewport\(\);/);
  assert.match(screen, /keyboard\.open\s*\?\s*\{ height: keyboard\.height, transform: `translateY\(\$\{keyboard\.offsetTop\}px\)` \}/);
  // Newest messages stay in view when the area shrinks.
  assert.match(screen, /list\.scrollTop = list\.scrollHeight/);
});

test("the home-bar padding is dropped while the keyboard is open", () => {
  assert.match(screen, /keyboard\.open \? "pb-\[12px\]" : "pb-\[calc\(12px\+env\(safe-area-inset-bottom\)\)\]"/);
});

test("the text box and send button share a row, with GIF, photo and video below on phones", () => {
  // The text box no longer takes a whole row of its own.
  assert.doesNotMatch(composer, /order-first basis-full/);
  assert.match(composer, /<div className="relative min-w-0 flex-1 sm:min-w-\[8rem\]">/);
  // Send is not pushed to the far end of a wrapped row.
  const send = composer.slice(composer.indexOf('aria-label="Send message"'));
  assert.doesNotMatch(send.slice(0, send.indexOf("</button>")), /ml-auto/);
  // The three media buttons live in one group that takes the second row on phones
  // and sits before the text box from the sm breakpoint up.
  const group = composer.match(/<div className="(order-last flex basis-full[^"]*)">/);
  assert.ok(group, "media button group");
  assert.match(group[1], /sm:order-first/);
  assert.match(group[1], /sm:basis-auto/);
  const inside = composer.slice(composer.indexOf(group[0]), composer.indexOf('<div className="relative min-w-0 flex-1'));
  for (const label of ["Send a GIF", "Attach photo", "Attach video"]) assert.match(inside, new RegExp(`aria-label="${label}"`));
  assert.doesNotMatch(inside, /aria-label="Send message"|aria-label="Message"/);
});
