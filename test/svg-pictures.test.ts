import test from "node:test";
import assert from "node:assert/strict";
import { prefixIds } from "../src/svg-pictures.js";

test("prefixes ids and every reference to them", () => {
  const svg = `<svg><defs><linearGradient id="g1"/><clipPath id="c"><rect/></clipPath></defs><path fill="url(#g1)" clip-path="url(#c)"/><use href="#c"/></svg>`;
  const out = prefixIds(svg, "p1-");
  assert.match(out, /id="p1-g1"/);
  assert.match(out, /fill="url\(#p1-g1\)"/);
  assert.match(out, /clip-path="url\(#p1-c\)"/);
  assert.match(out, /href="#p1-c"/);
  assert.doesNotMatch(out, /id="g1"|url\(#g1\)/);
});

test("leaves an svg without ids alone", () => {
  const svg = `<svg><path d="M0 0"/></svg>`;
  assert.equal(prefixIds(svg, "x-"), svg);
});

test("an id that is a prefix of another does not corrupt it", () => {
  const svg = `<svg><g id="a"/><g id="ab"/><path fill="url(#ab)"/></svg>`;
  const out = prefixIds(svg, "q-");
  assert.match(out, /id="q-ab"/);
  assert.match(out, /url\(#q-ab\)/);
  assert.doesNotMatch(out, /q-q-/);
});
