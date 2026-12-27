import type { LookupResult } from "./subject.ts";

/** The part of CEL that attribute conditions for GitHub tokens commonly use. */
export type Node =
  | { kind: "string"; value: string }
  | { kind: "bool"; value: boolean }
  | { kind: "list"; items: Node[] }
  | { kind: "attribute"; name: string }
  | { kind: "has"; name: string }
  | { kind: "not"; operand: Node }
  | { kind: "logic"; operator: "&&" | "||"; left: Node; right: Node }
  | { kind: "test"; operator: string; left: Node; right: Node; text: string };

export type Value =
  | { type: "string"; value: string }
  | { type: "bool"; value: boolean }
  | { type: "list"; items: Value[] }
  | { type: "error"; reason: string }
  | { type: "unknown"; reason: string };

/** The condition uses syntax outside the supported part. */
export class Unsupported extends Error {}

interface Token {
  kind: "string" | "name" | "symbol" | "end";
  text: string;
  start: number;
  end: number;
}

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t" };
const MAX_DEPTH = 64;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern =
    /\s+|(?<string>'(?:[^'\\\r\n]|\\.)*'|"(?:[^"\\\r\n]|\\.)*")|(?<name>[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)|(?<symbol>&&|\|\||==|!=|[!()[\],.])/y;
  while (pattern.lastIndex < source.length) {
    const start = pattern.lastIndex;
    const match = pattern.exec(source);
    if (!match) {
      const near = source.slice(start, start + 20);
      throw new Unsupported(
        /^\d/.test(near)
          ? "Numbers are not evaluated here. Claims such as repository_id are strings in GitHub's token, so quote the value."
          : `The part starting at "${near}" is not evaluated here.`,
      );
    }
    const end = pattern.lastIndex;
    const { string, name, symbol } = match.groups ?? {};
    if (string !== undefined) {
      const text = string.slice(1, -1).replace(/\\(.)/g, (_, char: string) => {
        if (/[\\?"'`]/.test(char)) {
          return char;
        }
        const special = ESCAPES[char];
        if (special === undefined) {
          throw new Unsupported(`The escape \\${char} is not evaluated here.`);
        }
        return special;
      });
      tokens.push({ kind: "string", text, start, end });
    } else if (name !== undefined) {
      tokens.push({ kind: "name", text: name, start, end });
    } else if (symbol !== undefined) {
      tokens.push({ kind: "symbol", text: symbol, start, end });
    }
  }
  const { length } = source;
  tokens.push({ kind: "end", text: "", start: length, end: length });
  return tokens;
}

export function parseCondition(source: string): Node {
  const tokens = tokenize(source);
  let index = 0;
  let depth = 0;
  const peek = () => tokens[index] as Token;
  const next = () => tokens[index++] as Token;
  const accept = (text: string, kind: Token["kind"] = "symbol") => {
    if (peek().kind === kind && peek().text === text) {
      index++;
      return true;
    }
    return false;
  };
  const expect = (text: string) => {
    if (!accept(text)) {
      const found = peek().text || "the end";
      throw new Unsupported(`Expected "${text}" but found ${found}.`);
    }
  };

  function logic(operator: "&&" | "||", operand: () => Node): Node {
    let left = operand();
    while (accept(operator)) {
      left = { kind: "logic", operator, left, right: operand() };
    }
    return left;
  }

  function expression(): Node {
    if (++depth > MAX_DEPTH) {
      throw new Unsupported("The condition is nested too deeply.");
    }
    const node = logic("||", () => logic("&&", relation));
    depth--;
    return node;
  }

  function relation(): Node {
    const { start } = peek();
    const left = unary();
    const token = peek();
    const isTest =
      (token.kind === "symbol" && ["==", "!="].includes(token.text)) ||
      (token.kind === "name" && token.text === "in");
    if (!isTest) {
      return left;
    }
    const operator = next().text;
    const right = unary();
    const text = source.slice(start, tokens[index - 1]?.end);
    return { kind: "test", operator, left, right, text };
  }

  function unary(): Node {
    if (!accept("!")) {
      return primary();
    }
    if (++depth > MAX_DEPTH) {
      throw new Unsupported("The condition is nested too deeply.");
    }
    const operand = unary();
    depth--;
    return { kind: "not", operand };
  }

  function primary(): Node {
    const token = next();
    let node: Node;
    if (token.kind === "string") {
      node = { kind: "string", value: token.text };
    } else if (token.kind === "name") {
      node = named(token);
    } else if (token.text === "(" && token.kind === "symbol") {
      node = expression();
      expect(")");
    } else if (token.text === "[" && token.kind === "symbol") {
      const items: Node[] = [];
      if (!accept("]")) {
        do {
          items.push(unary());
        } while (accept(","));
        expect("]");
      }
      node = { kind: "list", items };
    } else {
      throw new Unsupported(
        `Expected a value but found ${token.text || "the end"}.`,
      );
    }
    if (peek().text === "." || peek().text === "[") {
      throw new Unsupported(
        "Calls and indexes on the result of an expression are not evaluated here.",
      );
    }
    return node;
  }

  function named(token: Token): Node {
    if (token.text === "true" || token.text === "false") {
      return { kind: "bool", value: token.text === "true" };
    }
    if (!accept("(")) {
      return { kind: "attribute", name: token.text };
    }
    const argument = expression();
    expect(")");
    if (token.text === "has" && argument.kind === "attribute") {
      return { kind: "has", name: argument.name };
    }
    const dot = token.text.lastIndexOf(".");
    const operator = token.text.slice(dot + 1);
    if (dot < 0 || !["startsWith", "endsWith", "contains"].includes(operator)) {
      throw new Unsupported(`${operator}() is not evaluated here.`);
    }
    return {
      kind: "test",
      operator,
      left: { kind: "attribute", name: token.text.slice(0, dot) },
      right: argument,
      text: source.slice(token.start, tokens[index - 1]?.end),
    };
  }

  const node = expression();
  if (peek().kind !== "end") {
    throw new Unsupported(`"${peek().text}" was not expected here.`);
  }
  return node;
}

const bool = (value: boolean): Value => ({ type: "bool", value });

function same(left: Value, right: Value): Value {
  if (
    (left.type === "string" && right.type === "string") ||
    (left.type === "bool" && right.type === "bool")
  ) {
    return bool(left.value === right.value);
  }
  return {
    type: "unknown",
    reason: "it compares values of different or unsupported types",
  };
}

function runTest(operator: string, left: Value, right: Value): Value {
  for (const side of [left, right]) {
    if (side.type === "error" || side.type === "unknown") {
      return side;
    }
  }
  if (operator === "==") {
    return same(left, right);
  }
  if (operator === "!=") {
    const result = same(left, right);
    return result.type === "bool" ? bool(!result.value) : result;
  }
  if (operator === "in") {
    if (right.type !== "list") {
      return { type: "unknown", reason: "in needs a list on its right" };
    }
    const results = right.items.map((item) => runTest("==", left, item));
    const hit = results.find((r) => r.type === "bool" && r.value);
    return hit ?? results.find((r) => r.type !== "bool") ?? bool(false);
  }
  if (left.type !== "string" || right.type !== "string") {
    return { type: "unknown", reason: `${operator}() needs strings` };
  }
  if (operator === "startsWith") {
    return bool(left.value.startsWith(right.value));
  }
  return bool(
    operator === "endsWith"
      ? left.value.endsWith(right.value)
      : left.value.includes(right.value),
  );
}

/**
 * Evaluates every part, so that each test is reported. In CEL an operand that settles && or ||
 * hides an error in the other one, which makes the order irrelevant.
 */
export function evaluate(
  node: Node,
  read: (name: string) => LookupResult,
  onTest: (node: Node, result: Value, left: Value) => void,
): Value {
  switch (node.kind) {
    case "string":
      return { type: "string", value: node.value };
    case "bool":
      return bool(node.value);
    case "list":
      return {
        type: "list",
        items: node.items.map((item) => evaluate(item, read, onTest)),
      };
    case "attribute": {
      const found = read(node.name);
      if (found.state === "present") {
        return { type: "string", value: found.value };
      }
      return found.state === "unknown"
        ? { type: "unknown", reason: found.reason }
        : { type: "error", reason: `the token has no ${node.name}` };
    }
    case "has": {
      const found = read(node.name);
      const result: Value =
        found.state === "unknown"
          ? { type: "unknown", reason: found.reason }
          : bool(found.state === "present");
      onTest(node, result, result);
      return result;
    }
    case "not": {
      const operand = evaluate(node.operand, read, onTest);
      if (operand.type === "bool") {
        return bool(!operand.value);
      }
      return operand.type === "error" || operand.type === "unknown"
        ? operand
        : { type: "unknown", reason: "! needs true or false" };
    }
    case "logic": {
      const settles = node.operator === "||";
      const sides = [node.left, node.right].map((side) =>
        evaluate(side, read, onTest),
      );
      if (sides.some((s) => s.type === "bool" && s.value === settles)) {
        return bool(settles);
      }
      return (
        sides.find((side) => side.type === "unknown") ??
        sides.find((side) => side.type === "error") ??
        (sides.every((side) => side.type === "bool")
          ? bool(!settles)
          : {
              type: "unknown",
              reason: `${node.operator} needs true or false`,
            })
      );
    }
    case "test": {
      const left = evaluate(node.left, read, onTest);
      const right = evaluate(node.right, read, onTest);
      const result = runTest(node.operator, left, right);
      onTest(node, result, left);
      return result;
    }
  }
}
