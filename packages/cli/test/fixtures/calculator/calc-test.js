import assert from "node:assert/strict";
import { test } from "node:test";
import { add, divide, multiply, power, subtract } from "./calc.js";

test("add returns the sum", () => {
  assert.equal(add(2, 3), 5);
});

test("subtract takes the second number from the first", () => {
  assert.equal(subtract(10, 4), 6);
});

test("multiply returns the product", () => {
  assert.equal(multiply(3, 4), 12);
});

test("divide keeps the fraction", () => {
  assert.equal(divide(7, 2), 3.5);
});

test("power raises the first number to the second", () => {
  assert.equal(power(2, 3), 8);
});
