import test from "node:test";
import assert from "node:assert/strict";
import { decodeHalf, rankEmbeddings } from "../src/fontid/identify.js";

test("decodes the little-endian float16 index exported by FontID", () => {
  const bytes = Uint8Array.from([0x00, 0x3c, 0x00, 0xbc, 0x00, 0x38, 0x00, 0x00]);
  assert.deepEqual([...decodeHalf(bytes.buffer)], [1, -1, .5, 0]);
});

test("ranks by cosine similarity and keeps the best style of each family", () => {
  const styles = [
    { family_name: "A", style_name: "A Regular", foundry: "", slug: "a" },
    { family_name: "A", style_name: "A Bold", foundry: "", slug: "a" },
    { family_name: "B", style_name: "B Regular", foundry: "", slug: "b" },
  ];
  const hits = rankEmbeddings(Float32Array.of(1, 0), Float32Array.of(0, 1, 2, 0, 1, 1), styles);
  assert.deepEqual(hits.map(hit => hit.style_name), ["A Bold", "B Regular"]);
});

test("limits the number of families returned", () => {
  const styles = Array.from({ length: 12 }, (_, i) => ({ family_name: `F${i}`, style_name: `F${i} Regular`, foundry: "", slug: `f${i}` }));
  const vectors = Float32Array.from(styles.flatMap((_, i) => [1, i / 12]));
  assert.equal(rankEmbeddings(Float32Array.of(1, 0), vectors, styles, 5).length, 5);
});

test("rejects an index that does not match the vectors", () => {
  const styles = [{ family_name: "A", style_name: "A", foundry: "", slug: "a" }];
  assert.throws(() => rankEmbeddings(Float32Array.of(1), Float32Array.of(1, 2), styles));
  assert.throws(() => rankEmbeddings(new Float32Array(0), new Float32Array(0), styles));
});
