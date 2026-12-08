const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

test('discovery avatars declare their rendered 80px size', () => {
  const component = readFileSync('src/components/people/DiscoverUserCard.tsx', 'utf8');
  assert.match(component, /<Image[^>]+sizes="80px"/);
});
