/// <reference lib="deno.ns" />
// 0.33.0移行の回帰テスト: 切り出し先の保存失敗で元ページが消えないこと
import {
  assertEquals,
  createErr,
  createOk,
  isErr,
  mock,
  unwrapErr,
  unwrapOk,
} from "./deps/test.ts";
import type { NewPageHook, Page } from "./mod.ts";

const depsUrl = import.meta.resolve("./deps/scrapbox.ts");
const selectionUrl = import.meta.resolve("./selection.ts");

const fakeSocket = { connected: true } as never;
let patchCalls: { project: string; title: string }[] = [];
let renders: unknown[][] = [];
let sourcePatchOk = true;
let destinationResults = new Map<string, boolean>();

const patch = (
  project: string,
  title: string,
  _updater: unknown,
  _options: unknown,
) => {
  patchCalls.push({ project, title });
  const result = title === "source"
    ? sourcePatchOk ? createOk(title) : createErr(new Error("source failed"))
    : destinationResults.get(title) === false
    ? createErr(new Error("destination failed"))
    : createOk(title);
  return Promise.resolve(result);
};

mock.module(depsUrl, {
  namedExports: {
    connect: () => Promise.resolve(createOk(fakeSocket)),
    delay: () => Promise.resolve(),
    disconnect: () => Promise.resolve(createOk(undefined)),
    encodeTitleURI: (title: string) => title,
    getIndentCount: () => 0,
    isErr,
    openInTheSameTab: () => {},
    patch,
    takeInternalLines: () => [{ text: "selected text" }],
    unwrapErr,
    unwrapOk,
    useStatusBar: () => ({
      render: (...args: unknown[]) => {
        renders.push(args);
      },
      dispose: () => {},
    }),
  },
});
mock.module(selectionUrl, {
  namedExports: {
    getSelection: () => ({
      selectionRange: {
        start: { line: 0, char: 0 },
        end: { line: 0, char: 13 },
      },
      selectedText: "selected text",
    }),
  },
});

const { makeNewPage } = await import("./mod.ts");
// 失敗ケースでconsole.errorが出るが、テスト出力を汚さないように差し替える
console.error = () => {};

const makeHook = (pages: Page[]): NewPageHook => {
  const hook = () => ({ text: "replacement", pages });
  hook.hookName = "test-hook";
  return hook as unknown as NewPageHook;
};

const setup = () => {
  patchCalls = [];
  renders = [];
  sourcePatchOk = true;
  destinationResults = new Map();
  Object.assign(globalThis, {
    scrapbox: {
      Layout: "page",
      Project: { name: "src-project" },
      Page: { title: "source", lines: [{ text: "selected text" }] },
    },
  });
};

const page = (title: string): Page => ({
  project: "dest-project",
  title,
  lines: ["line"],
  mode: "noopen",
});
const removeSucceeded = () =>
  renders.some(([icon, label]) =>
    (icon as { type?: string })?.type === "check-circle" &&
    (label as { text?: string })?.text === "Removed."
  );
const failureShown = () =>
  renders.some(([icon]) =>
    (icon as { type?: string })?.type === "exclamation-triangle"
  );

Deno.test("切り出し先が複数ある場合、すべての保存を共有socketで行う", async () => {
  setup();
  destinationResults.set("dest-1", true);
  destinationResults.set("dest-2", true);
  const cut = makeNewPage({
    hooks: [makeHook([page("dest-1"), page("dest-2")])],
    socket: fakeSocket,
  });
  await cut?.();
  assertEquals(patchCalls.map(({ title }) => title), [
    "dest-1",
    "dest-2",
    "source",
  ]);
  assertEquals(removeSucceeded(), true);
});

Deno.test("切り出し先の一部が失敗したら元ページを書き換えず、成功表示もしない", async () => {
  setup();
  destinationResults.set("dest-1", true);
  destinationResults.set("dest-2", false);
  const cut = makeNewPage({
    hooks: [makeHook([page("dest-1"), page("dest-2")])],
    socket: fakeSocket,
  });
  await cut?.();
  assertEquals(patchCalls.map(({ title }) => title), ["dest-1", "dest-2"]);
  assertEquals(patchCalls.some(({ title }) => title === "source"), false);
  assertEquals(removeSucceeded(), false);
  assertEquals(failureShown(), true);
});

Deno.test("元ページの書き換えが失敗したら成功表示をしない", async () => {
  setup();
  destinationResults.set("dest-1", true);
  sourcePatchOk = false;
  const cut = makeNewPage({
    hooks: [makeHook([page("dest-1")])],
    socket: fakeSocket,
  });
  await cut?.();
  assertEquals(patchCalls.map(({ title }) => title), ["dest-1", "source"]);
  assertEquals(removeSucceeded(), false);
  assertEquals(failureShown(), true);
});
