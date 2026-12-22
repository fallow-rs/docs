import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  CHARACTER_LIMIT,
  LINE_BUDGETS,
  buildBaseline,
  buildIndex,
  checkBareFlag,
  checkComponents,
  checkDiagrams,
  checkEmDash,
  checkEnding,
  checkFrontmatter,
  checkHidden,
  checkHistory,
  checkInbound,
  checkLinks,
  checkMdxSyntax,
  checkNavigation,
  checkProject,
  checkSize,
  checkTermLinks,
  checkTerms,
  compareBaseline,
  describeDiagram,
  flowchartLabelProblems,
  nextBaseline,
  parseArguments,
  summarize,
} from "./check-pages.mjs";

const DESCRIPTION = "What the reader gets from the page, in one sentence that a search engine shows as a complete result snippet.";
const FRONTMATTER = `---\ntitle: "Page"\ndescription: "${DESCRIPTION}"\n---\n`;
const EM_DASH = String.fromCodePoint(0x2014);

const page = (body) => `${FRONTMATTER}\n${body}\n`;
const lines = (found) => found.map((entry) => entry.line);
const pagesOf = (entries) => new Map(Object.entries(entries));
const docsJsonOf = (...pages) =>
  JSON.stringify({ navigation: { tabs: [{ tab: "Documentation", groups: [{ group: "G", icon: "i", pages }] }] } }, null, 2);

// ---------------------------------------------------------------------------
// link-target

const LINK_PAGES = pagesOf({
  "index.mdx": page("## Start"),
  "cli/dupes.mdx": page("## Options\n## Exit codes {#exit-codes}"),
  "analysis/index.mdx": page("## Families"),
  "analysis/dead-code.mdx": page("## Unused files"),
  "cloud/beacon.mdx": page("## Setup"),
});
const links = (body, assetExists = () => true) => {
  const pages = new Map([...LINK_PAGES, ["guides/task.mdx", body]]);
  return checkLinks("guides/task.mdx", body, buildIndex(pages), assetExists);
};

test("link-target accepts pages, anchors, landings and trailing slashes", () => {
  const body = [
    "[a](/cli/dupes) [b](/cli/dupes/#options) [c](/cli/dupes#exit-codes)",
    '<Card href="/analysis/dead-code#unused-files" />',
    "[landing](/cli) [index](/analysis/) [root](/) [query](/cli/dupes?x=1)",
    "[full](https://fallow.tools/docs/cli/dupes/) [file](https://fallow.tools/docs/llms.txt)",
    "[external](https://github.com/fallow-rs/fallow) [mail](mailto:a@example.com)",
  ].join("\n");
  assert.deepEqual(links(body), []);
});

test("link-target reports a missing page, a missing anchor and a missing same-page anchor", () => {
  const found = links("## Here\n[a](/cli/missing)\n[b](/cli/dupes#nowhere)\n[c](#here) [d](#gone)");
  assert.deepEqual(lines(found), [2, 3, 4]);
  assert.match(found[0].message, /No page serves \/cli\/missing/u);
  assert.match(found[1].message, /\/cli\/dupes has no heading with the id #nowhere/u);
  assert.match(found[2].message, /#gone/u);
});

test("link-target reports an anchor on a generated landing page", () => {
  const [found] = links("[a](/cli/#global-options)");
  assert.match(found.message, /generated landing page/u);
});

test("link-target checks only the page of cloud links and full URLs", () => {
  assert.deepEqual(links("[a](/cloud/beacon#any-anchor) [b](https://docs.fallow.cloud/beacon#x) [c](https://fallow.tools/docs/cli/dupes#x)"), []);
  assert.deepEqual(lines(links("[a](/cloud/missing)\n[b](https://docs.fallow.cloud/missing)\n[c](https://fallow.tools/docs/nope)")), [1, 2, 3]);
});

test("link-target ignores links in code and checks assets", () => {
  assert.deepEqual(links("`[a](/cli/missing)`\n```md\n[b](/cli/missing)\n```"), []);
  const found = links("![logo](/images/missing.png) ![ok](/images/ok.png)", (path) => path === "images/ok.png");
  assert.deepEqual(lines(found), [1]);
  assert.match(found[0].message, /images\/missing\.png/u);
});

// ---------------------------------------------------------------------------
// nav-complete

test("nav-complete accepts a navigation that lists each page once", () => {
  const pages = pagesOf({ "index.mdx": "", "cli/dupes.mdx": "" });
  assert.deepEqual(checkNavigation(pages, docsJsonOf("index", "cli/dupes")), []);
});

test("nav-complete reports a page outside the navigation, a missing page and a duplicate", () => {
  const pages = pagesOf({ "index.mdx": "", "cli/dupes.mdx": "", "cli/orphan.mdx": "" });
  const found = checkNavigation(pages, docsJsonOf("index", "cli/dupes", "cli/dupes", "cli/gone"));
  assert.deepEqual(
    found.map((entry) => [entry.path, entry.message.slice(0, 40)]),
    [
      ["cli/orphan.mdx", "The page is not in docs.json. Add it to "],
      ["docs.json", 'docs.json lists "cli/dupes" 2 times. Lis'],
      ["docs.json", 'docs.json lists "cli/gone", but cli/gone'],
    ],
  );
  assert.equal(found[1].line, 13);
});

// ---------------------------------------------------------------------------
// page-size

test("page-size accepts a page at its budget and pages without a budget", () => {
  const atBudget = `${"line\n".repeat(LINE_BUDGETS.get("concepts"))}`;
  assert.deepEqual(checkSize("concepts/graph.mdx", atBudget), []);
  assert.deepEqual(checkSize("cli/audit.mdx", "line\n".repeat(2000)), []);
});

test("page-size does not count the code block lines of a rule page", () => {
  const code = ["```ts", ..."line\n".repeat(100).trim().split("\n"), "```"].join("\n");
  assert.deepEqual(checkSize("rules/unused-file.mdx", `${"line\n".repeat(70)}${code}\n`), []);
  assert.equal(checkSize("rules/unused-file.mdx", "line\n".repeat(81)).length, 1);
  assert.equal(checkSize("concepts/graph.mdx", `${"line\n".repeat(140)}${code}\n`).length, 1);
});

test("page-size reports lines over the budget of the page type and characters over the hard limit", () => {
  const [lineViolation] = checkSize("quickstart.mdx", "line\n".repeat(151));
  assert.deepEqual(lineViolation.measure, { name: "lines", value: 151 });
  const [characterViolation] = checkSize("cli/audit.mdx", "x".repeat(CHARACTER_LIMIT + 1));
  assert.deepEqual(characterViolation.measure, { name: "characters", value: CHARACTER_LIMIT + 1 });
  assert.equal(checkSize("rules/unused-files.mdx", "line\n".repeat(81)).length, 1);
});

// ---------------------------------------------------------------------------
// history-text

const history = (body) => checkHistory("guides/task.mdx", body).map((entry) => entry.message.split('"')[1]);

test("history-text reports version history and roadmap wording", () => {
  assert.deepEqual(
    history(
      [
        "Since v1.2, fallow reads the file.",
        "Before v1.2 the option had no effect.",
        "As of v3.0 this works.",
        "Since 3.26.0, the build directory is ignored.",
        "Before fallow 3.32 handles were longer.",
        "This option was added in version 2.",
        "The rule was introduced in v2.4.",
        "Fallow previously reported this.",
        "Fallow no longer reports this.",
        "The flag is now an alias. Both options are now stable.",
        "Fallow now supports Bun.",
        "Support will be added later. Coming soon.",
        "We fix this in a follow-up. See the follow-up PR.",
      ].join("\n"),
    ),
    [
      "Since v1.2",
      "Before v1.2",
      "As of v3.0",
      "Since 3.26.0",
      "Before fallow 3.32",
      "added in version 2",
      "introduced in v2",
      "previously",
      "Fallow no longer",
      "is now",
      "are now",
      "now supports",
      "will be added",
      "Coming soon",
      "in a follow-up",
      "follow-up PR",
    ],
  );
});

test("history-text skips generated blocks and checks the text around them", () => {
  const page = [
    "{/* generated:start rule stale-suppression */}",
    "The export is now used.",
    "{/* generated:end */}",
    "",
    "The flag is now an alias.",
  ].join("\n");
  const found = checkHistory("rules/stale-suppression.mdx", page);
  assert.deepEqual(found.map((entry) => entry.line), [5]);
  assert.deepEqual(checkEmDash("rules/a.mdx", page.replace("now used", `now${String.fromCodePoint(0x2014)}used`)).length, 1);
});

test("history-text ignores the known false positives", () => {
  assert.deepEqual(
    history(
      [
        "```bash",
        "# now run fallow again, it is now faster",
        "```",
        "Run `fallow --since v1.2` to compare.",
        "Check the project right now. Now run fallow again.",
        "Compare against a previously saved baseline file.",
        "A marker is stale when it no longer matches any issue.",
        "Delete the code that is no longer used.",
        "pnpm before 10.5.1 ignores the overrides.",
        "The beacon reads the data from V8.",
        "Suggested follow-up: the read-only follow-up commands.",
        "Fallow knows the files now.",
      ].join("\n"),
    ),
    [],
  );
});

// ---------------------------------------------------------------------------
// hidden-content

const hidden = (body) => lines(checkHidden("guides/task.mdx", body));

test("hidden-content reports a callout or a requirement inside an Accordion or a Tab", () => {
  const body = [
    '<Accordion title="More">',
    "  <Warning>Do not run this in production.</Warning>",
    "  You need Node.js 22.",
    "</Accordion>",
    "<Tabs>",
    '  <Tab title="npm">',
    "    - Requires npm 10.",
    "    <Note>A note.</Note>",
    "  </Tab>",
    "</Tabs>",
    '<Tab title="one line"><Info>Hidden.</Info></Tab>',
  ].join("\n");
  assert.deepEqual(hidden(body), [2, 3, 7, 8, 11]);
});

test("hidden-content accepts callouts outside the containers and other content inside", () => {
  const body = [
    "<Warning>Visible.</Warning>",
    "You need Node.js 22.",
    "<AccordionGroup>",
    "<Tabs>",
    '  <Tab title="npm">',
    "    ```bash",
    "    # You need this comment only in code",
    "    ```",
    "    Run `<Note>` in text.",
    "  </Tab>",
    "</Tabs>",
    "<Note>After the tabs.</Note>",
    '<Tab title="closed" />',
    "<Info>Not inside a container.</Info>",
  ].join("\n");
  assert.deepEqual(hidden(body), []);
});

// ---------------------------------------------------------------------------
// frontmatter

const frontmatter = (text) => checkFrontmatter("guides/task.mdx", text).map((entry) => entry.message);

test("frontmatter accepts the allowed keys", () => {
  assert.deepEqual(
    frontmatter(`---\ntitle: "A"\nsidebarTitle: "B"\ndescription: 'It''s fine. ${DESCRIPTION}'\nkeywords: ["a", "b"]\nicon: "x"\nmode: "wide"\n---\nBody`),
    [],
  );
});

test("frontmatter reports a missing field, an unknown key, a short or long description and a repeated title", () => {
  assert.deepEqual(frontmatter("No frontmatter"), ["The page has no frontmatter. Add a title and a description."]);
  assert.deepEqual(frontmatter('---\ntitle: "A"\ntype: "guide"\n---\n'), [
    "The frontmatter has no description.",
    'The site does not accept the frontmatter key "type". Allowed keys: title, description, keywords, icon, sidebarTitle, mode.',
  ]);
  assert.match(frontmatter(`---\ntitle: "A"\ndescription: "${"x".repeat(156)}"\n---\n`)[0], /156 characters\. The limit is 155/u);
  assert.match(frontmatter(`---\ntitle: "A"\ndescription: "${"x".repeat(99)}"\n---\n`)[0], /99 characters\. The minimum is 100/u);
  assert.match(frontmatter(`---\ntitle: "${DESCRIPTION}"\ndescription: "${DESCRIPTION}"\n---\n`)[0], /repeats the title/u);
});

test("frontmatter ignores nested YAML lines and descriptions of exactly 100 and 155 characters", () => {
  for (const length of [100, 155]) {
    assert.deepEqual(frontmatter(`---\ntitle: "A"\ndescription: "${"x".repeat(length)}"\nkeywords:\n  - unknown: value\n---\n`), []);
  }
});

// ---------------------------------------------------------------------------
// components

test("components reports a component that the site does not render", () => {
  const found = checkComponents("guides/task.mdx", page('<Frame>\n<Card title="a" />\n</Frame>\n<ParamField />'));
  assert.deepEqual(found.map((entry) => entry.message.split(".")[0]), [
    "The site does not render the component <Frame>",
    "The site does not render the component <Frame>",
    "The site does not render the component <ParamField>",
  ]);
});

test("components ignores placeholders and generics in code", () => {
  const body = page("Use `--root <PATH>` and `Array<T>`.\n```ts\nconst x: Map<Key, Value> = new Map();\nreturn <MyComponent />;\n```\n<div><img src=\"/images/a.png\" /></div>");
  assert.deepEqual(checkComponents("guides/task.mdx", body), []);
});

// ---------------------------------------------------------------------------
// ending

test("ending reports a card grid after the last H2 and more than 3 links under Next", () => {
  const cards = page("## Steps\n\n## See also\n\n<CardGroup>\n<Card href=\"/a\" />\n</CardGroup>");
  assert.deepEqual(lines(checkEnding("guides/task.mdx", cards)), [10]);
  const many = page("## Next\n\n- [a](/a)\n- [b](/b)\n- [c](/c)\n- [d](/d)");
  assert.match(checkEnding("concepts/graph.mdx", many)[0].message, /4 links. The limit is 3/u);
});

test("ending accepts a short link list, a card grid before the last H2, and pages outside its scope", () => {
  assert.deepEqual(checkEnding("quickstart.mdx", page("<CardGroup></CardGroup>\n## Next\n\n- [a](/a)\n- [b](/b)\n- [c](/c)")), []);
  assert.deepEqual(checkEnding("cli/dupes.mdx", page("## Related\n<CardGroup></CardGroup>")), []);
  assert.deepEqual(checkEnding("guides/task.mdx", page("## Limits\n\n- [a](/a)\n- [b](/b)\n- [c](/c)\n- [d](/d)")), []);
  assert.deepEqual(checkEnding("guides/task.mdx", page("```md\n## Next\n<CardGroup>\n```")), []);
});

// ---------------------------------------------------------------------------
// em-dash

test("em-dash reports a dash in prose and ignores tool output in code", () => {
  const body = `Prose ${EM_DASH} here.\n\`a ${EM_DASH} b\`\n\`\`\`text\nfallow ${EM_DASH} output\n\`\`\`\nAn en dash – and a hyphen - pass.`;
  assert.deepEqual(lines(checkEmDash("guides/task.mdx", body)), [1]);
});

// ---------------------------------------------------------------------------
// mdx-syntax

test("mdx-syntax accepts each MDX construct that the pages use", () => {
  const body = [
    "{/* generated:start cli-options dupes */}",
    "{/* a comment",
    "   over two lines */}",
    "## Exit codes {#exit-codes}",
    '<CardGroup cols={2}>',
    '  <Card title="A <b> & {c}" icon="x" href="/cli/dupes">',
    "    Card text.",
    "  </Card>",
    "</CardGroup>",
    '<div style={{ display: "flex", gap: "8px" }}>',
    '  <img src="/images/a.svg" alt="a: B (71)" />',
    "</div>",
    "<Tabs>",
    '<Tab title="npm">',
    "```bash",
    "fallow <path> {a,b} --x",
    "```",
    "</Tab>",
    "</Tabs>",
    "Read `<PATH>` and `{issue_type}`, escape \\< and \\{x\\}, see <https://fallow.tools/docs>.",
    "| Cell `a<b` | [link `{x}`](/cli/dupes) | 1 > 0 |",
    "A line<br />break.",
  ].join("\n");
  assert.deepEqual(checkMdxSyntax("cli/dupes.mdx", `---\ndescription: "A Vue <script setup> file {x}"\n---\n${body}\n`), []);
});

test("mdx-syntax reports a bare angle bracket, a bare brace, an unknown or unclosed tag and a module line", () => {
  const body = [
    "Strip types for TS<->JS clone matching.",
    "| `fallow://explain` | Read fallow://explain/{issue_type}. |",
    "Same payload as fallow explain <issue-type> --format json.",
    "[See {x}](/cli/dupes)",
    "Open a <div> here.",
    "A <Badge> tag.",
    "<!-- an HTML comment -->",
    "export const a = 1",
    "A 1 < 2 comparison.",
  ].join("\n");
  assert.deepEqual(lines(checkMdxSyntax("guides/task.mdx", page(body))), [6, 7, 7, 8, 9, 9, 10, 11, 12, 13, 14]);
});

test("term-owner skips MDX comments, the frontmatter and tilde fences, and reads underscores, plurals and line breaks", () => {
  const terms = termsOf(["plugin", "concepts/plugins"], ["clone family", "analysis/duplication"], ["entry point", "concepts/entry-points"]);
  const pages = pagesOf({
    "concepts/plugins.mdx": '---\ntitle: "P"\ndescription: "D"\nkeywords: ["**plugin**"]\n---\n\n{/* **plugin** */}\n\n~~~md\n**plugin**\n~~~\n',
    "analysis/duplication.mdx": page("A **clone family** is a set."),
    "concepts/entry-points.mdx": page("An __entry\npoint__ is a file."),
    "guides/task.mdx": page("**Clone families** group the clones."),
  });
  assert.deepEqual(
    checkTerms(terms, pages).map(({ path, line }) => [path, line]),
    [
      ["TERMS.md", 7],
      ["guides/task.mdx", 6],
    ],
  );
});

test("term-owner reports each extra definition, and other pages also when the owner page is missing", () => {
  const terms = termsOf(["plugin", "concepts/plugins"], ["severity", "concepts/missing"]);
  const pages = pagesOf({
    "concepts/plugins.mdx": page("A **plugin**.\n\nA **plugin**.\n\nA **plugins**."),
    "guides/task.mdx": page("A **severity** is a level. Not **severitys**."),
  });
  assert.deepEqual(
    checkTerms(terms, pages).map(({ path, line }) => [path, line]),
    [
      ["concepts/plugins.mdx", 8],
      ["concepts/plugins.mdx", 10],
      ["TERMS.md", 8],
      ["guides/task.mdx", 6],
    ],
  );
});

test("term-owner reads compact rows and Windows line ends", () => {
  const terms = "## Terms to use\r\n\r\n|Term|Definition|Owner page|Do not use|\r\n|:--|:--|:--|:--|\r\n|plugin|Meaning.|`concepts/missing`|other|\r\n";
  assert.deepEqual(checkTerms(terms, pagesOf({})).map(({ path, line }) => [path, line]), [["TERMS.md", 5]]);
});

// ---------------------------------------------------------------------------
// inbound-links

const INBOUND_PAGES = buildIndex(
  pagesOf({
    "explanations/dead-code.mdx": page('## Unused files {#unused-files}\n## Unused exports\n<div id="tools" />'),
    "concepts/entry-points.mdx": page("## Entry points {#entry-points}"),
    "cli/dupes.mdx": page("## Options"),
  }),
);
// ---------------------------------------------------------------------------
// term-owner

const termsOf = (...rows) =>
  ["# Terms", "", "## Terms to use", "", "| Term | Definition | Owner page | Do not use |", "|:--|:--|:--|:--|", ...rows.map(([term, owner]) => `| ${term} | Meaning. | \`${owner}\` | other |`), "", "## Internal names", "", "| Internal name | Say instead |", "|:--|:--|", "| sidecar | type-aware analysis |", ""].join("\n");

test("term-owner accepts one bold definition on the owner page and a rule page as owner", () => {
  const pages = pagesOf({
    "concepts/entry-points.mdx": page("An **entry point** is a file."),
    "rules/unused-file.mdx": page("## What it reports"),
    "guides/task.mdx": page("Start at an [entry point](/concepts/entry-points).\n\n```md\nAn **entry point** in code.\n```"),
  });
  assert.deepEqual(checkTerms(termsOf(["entry point", "concepts/entry-points"], ["unused file", "rules/unused-file"]), pages), []);
});

test("term-owner reports a missing owner page, a missing or repeated definition, and a definition on another page", () => {
  const terms = termsOf(["entry point", "concepts/entry-points"], ["plugin", "concepts/plugins"], ["finding", "concepts/findings"], ["gate", "concepts/gates"]);
  const pages = pagesOf({
    "concepts/entry-points.mdx": page("Text without a definition."),
    "concepts/plugins.mdx": page("A **plugin** knows a tool.\n\nEach **Plugin** has a name."),
    "concepts/findings.mdx": page("A **finding** is one problem."),
    "guides/task.mdx": page("Intro.\n\nA **finding** is a problem."),
  });
  const found = checkTerms(terms, pages);
  assert.deepEqual(
    found.map(({ rule, path, line }) => [rule, path, line]),
    [
      ["term-owner", "TERMS.md", 7],
      ["term-owner", "concepts/plugins.mdx", 8],
      ["term-owner", "guides/task.mdx", 8],
      ["term-owner", "TERMS.md", 10],
    ],
  );
  assert.match(found[0].message, /does not define "entry point" in bold/u);
  assert.match(found[1].message, /again\. Keep the first definition, on line 6/u);
  assert.match(found[2].message, /concepts\/findings/u);
  assert.match(found[3].message, /concepts\/gates\.mdx does not exist/u);
});

const inbound = (value) => checkInbound(JSON.stringify(value, null, 2), INBOUND_PAGES);

test("inbound-links accepts existing pages, explicit ids, landings and moved pages", () => {
  assert.deepEqual(
    inbound({
      links: [
        "explanations/dead-code",
        "explanations/dead-code#unused-files",
        "explanations/dead-code#tools",
        "cli",
        "old/entry-points#entry-points",
        "older/page",
      ],
      moved: { "old/entry-points": "concepts/entry-points", "older/page": "old/entry-points" },
    }),
    [],
  );
});

test("inbound-links reports a missing page, a missing anchor and a generated id, and names the fix", () => {
  const found = inbound({
    links: ["explanations/gone", "explanations/dead-code#unused-types", "explanations/dead-code#unused-exports", "cli#options"],
  });
  assert.deepEqual(lines(found), [3, 4, 5, 6]);
  assert.match(found[0].message, /No page serves \/explanations\/gone\..*keep the page at this path, or add the path to "moved"/u);
  assert.match(found[1].message, /no heading with the id #unused-types\..*Released fallow versions link to this URL.*explicit \{#unused-types\}/u);
  assert.match(found[2].message, /id from the heading text/u);
  assert.match(found[3].message, /generated landing page/u);
});

test("inbound-links reports a moved target that does not exist and a loop", () => {
  const found = inbound({
    links: ["a/page", "b/page"],
    moved: { "a/page": "a/missing", "b/page": "c/page", "c/page": "b/page" },
  });
  assert.equal(found.length, 3);
  assert.match(found[0].message, /sends \/a\/page to \/a\/missing, but no page serves/u);
  assert.match(found[1].message, /loop/u);
  assert.match(found[2].message, /"moved" sends \/a\/page to \/a\/missing/u);
});

// ---------------------------------------------------------------------------
// Baseline

const VIOLATIONS = [
  { rule: "history-text", path: "cli/a.mdx", line: 3, message: "" },
  { rule: "history-text", path: "cli/a.mdx", line: 9, message: "" },
  { rule: "page-size", path: "analysis/b.mdx", line: 251, message: "", measure: { name: "lines", value: 300 } },
];

test("the baseline counts violations per file and records a size ceiling", () => {
  const { rules } = buildBaseline(VIOLATIONS);
  assert.deepEqual(rules["history-text"], { "cli/a.mdx": 2 });
  assert.deepEqual(rules["page-size"], { "analysis/b.mdx": { lines: 315 } });
  assert.deepEqual(rules["em-dash"], {});
});

test("a file within its baseline passes, and a file above it or without an entry fails", () => {
  const baseline = buildBaseline(VIOLATIONS);
  assert.deepEqual(compareBaseline(VIOLATIONS, baseline), { worse: [], stale: [] });

  const worse = [
    ...VIOLATIONS,
    { rule: "history-text", path: "cli/a.mdx", line: 12, message: "" },
    { rule: "em-dash", path: "guides/new.mdx", line: 1, message: "" },
  ];
  assert.deepEqual(
    compareBaseline(worse, baseline).worse.map((entry) => [entry.rule, entry.path, entry.value, entry.limit]),
    [
      ["history-text", "cli/a.mdx", 3, 2],
      ["em-dash", "guides/new.mdx", 1, 0],
    ],
  );
  const sized = (value) => [VIOLATIONS[0], VIOLATIONS[1], { ...VIOLATIONS[2], measure: { name: "lines", value } }];
  assert.deepEqual(compareBaseline(sized(315), baseline), { worse: [], stale: [] });
  assert.equal(compareBaseline(sized(316), baseline).worse[0].measure, "lines");
});

test("a file better than its baseline is stale until the baseline is lowered", () => {
  const baseline = buildBaseline(VIOLATIONS);
  const { stale } = compareBaseline([VIOLATIONS[0]], baseline);
  assert.deepEqual(stale.map((entry) => [entry.rule, entry.path, entry.measure, entry.value, entry.limit]), [
    ["page-size", "analysis/b.mdx", "lines", 0, 315],
    ["history-text", "cli/a.mdx", "count", 1, 2],
  ]);
});

test("a size below its ceiling is not stale, and an update does not raise the ceiling", () => {
  const baseline = buildBaseline(VIOLATIONS);
  const smaller = [VIOLATIONS[0], VIOLATIONS[1], { ...VIOLATIONS[2], measure: { name: "lines", value: 280 } }];
  assert.deepEqual(compareBaseline(smaller, baseline), { worse: [], stale: [] });

  const larger = [VIOLATIONS[0], VIOLATIONS[1], { ...VIOLATIONS[2], measure: { name: "lines", value: 310 } }];
  assert.deepEqual(nextBaseline(larger, baseline, false).baseline.rules["page-size"], { "analysis/b.mdx": { lines: 315 } });
});

test("updating the baseline refuses to raise a number unless regressions are allowed", () => {
  const baseline = buildBaseline([VIOLATIONS[0]]);
  const refused = nextBaseline(VIOLATIONS, baseline, false);
  assert.equal(refused.ok, false);
  assert.equal(refused.worse.length, 2);

  const allowed = nextBaseline(VIOLATIONS, baseline, true);
  assert.deepEqual(allowed, { ok: true, baseline: buildBaseline(VIOLATIONS) });

  const lowered = nextBaseline([VIOLATIONS[0]], buildBaseline(VIOLATIONS), false);
  assert.deepEqual(lowered.baseline.rules["history-text"], { "cli/a.mdx": 1 });
});

test("the summary separates violations in the baseline from new ones", () => {
  const rows = summarize(VIOLATIONS, [{ rule: "history-text", path: "cli/a.mdx" }]);
  assert.deepEqual(rows.find((row) => row.rule === "history-text"), { rule: "history-text", baseline: 0, files: 0, new: 2 });
  assert.deepEqual(rows.find((row) => row.rule === "page-size"), { rule: "page-size", baseline: 1, files: 1, new: 0 });
});

test("the arguments allow --allow-regression only with --update-baseline", () => {
  assert.deepEqual(parseArguments(["--update-baseline", "--allow-regression"]), { help: false, update: true, allowRegression: true });
  assert.throws(() => parseArguments(["--allow-regression"]), /only with --update-baseline/u);
  assert.throws(() => parseArguments(["--fix"]), /Unknown argument: --fix/u);
});

// ---------------------------------------------------------------------------
// Whole project and the written rules

test("a page that follows every rule passes the whole check", () => {
  const pages = pagesOf({
    "quickstart.mdx": page("## Before you start\n\nRead [Install](/installation#steps).\n\n## Next\n\n- [Entry points](/concepts/entry-points)"),
    "installation.mdx": page("## Steps {#steps}"),
    "concepts/entry-points.mdx": page("## Entry points {#entry-points}\n\n## Next\n\n- [First run](/quickstart)"),
  });
  const found = checkProject({
    pages,
    docsJson: docsJsonOf("quickstart", "installation", "concepts/entry-points"),
    inboundJson: JSON.stringify({ links: ["concepts/entry-points#entry-points"], moved: {} }),
  });
  assert.deepEqual(found, []);
});

test("the line budgets match the page types in PAGE-TYPES.md", () => {
  const written = new Map();
  const text = readFileSync(new URL("../PAGE-TYPES.md", import.meta.url), "utf8");
  for (const [, places, budget] of text.matchAll(/^\| [A-Z][a-z ]+ \| (`[^|]+`) \| (\d+) lines \|$/gmu)) {
    for (const [, place] of places.matchAll(/`([\w.-]+)\/?`/gu)) {
      written.set(place, Number(budget));
    }
  }
  assert.deepEqual(written, LINE_BUDGETS);
});

// ---------------------------------------------------------------------------
// diagram

const mermaid = (source) => `\`\`\`mermaid\n${source}\n\`\`\``;
const chain = (count) =>
  ["flowchart LR", ...Array.from({ length: count - 1 }, (_, index) => `  n${index}["step ${index}"] --> n${index + 1}["step ${index + 1}"]`)].join("\n");

test("diagram counts the nodes of a flowchart, without labels, shapes and subgraphs", () => {
  const source = [
    "flowchart TD",
    '  subgraph box["Entry points"]',
    '    main["src/index.ts"]',
    "  end",
    '  main -->|"import x"| lib["src/lib/index.ts"]',
    '  lib -. "re-export" .-> format["src/lib/format.ts"]',
    '  verdict{"Verdict?"} -- "fail" --> fix(["fix it"])',
    "  %% a comment is not a node",
  ].join("\n");
  assert.deepEqual(describeDiagram(source), { type: "flowchart", nodes: 5 });
});

test("diagram counts an unquoted edge label as a node, so the count is never too low", () => {
  assert.equal(describeDiagram("flowchart LR\n  a -- yes --> b").nodes, 3);
});

test("diagram counts the participants of a sequence diagram and the states of a state diagram", () => {
  const sequence = "sequenceDiagram\n  participant You\n  You->>Fallow: audit\n  Fallow-->>Git: diff\n  Note over You,Git: text";
  assert.deepEqual(describeDiagram(sequence), { type: "sequenceDiagram", nodes: 3 });
  const states = 'stateDiagram-v2\n  [*] --> open\n  open --> paid\n  state "Cancelled" as cancelled\n  paid --> [*]';
  assert.deepEqual(describeDiagram(states), { type: "stateDiagram-v2", nodes: 5 });
});

test("diagram accepts a diagram at the node limit and two diagrams on a page", () => {
  assert.deepEqual(checkDiagrams("concepts/a.mdx", page(`${mermaid(chain(11))}\n\n${mermaid(chain(3))}`)), []);
});

test("diagram reports an unsupported type, too many nodes, styling and a third diagram", () => {
  const text = page(
    [
      mermaid("graph LR\n  a --> b"),
      mermaid(chain(12)),
      mermaid("flowchart LR\n  a --> b\n  style a fill:#f00"),
      mermaid("flowchart LR\n  a:::hot --> b"),
    ].join("\n\n"),
  );
  const found = checkDiagrams("concepts/a.mdx", text);
  assert.ok(found.every((entry) => entry.rule === "diagram"));
  assert.match(found[0].message, /type "graph" is not supported/u);
  assert.match(found[1].message, /12 nodes\. The limit is 11/u);
  assert.match(found[2].message, /own style/u);
  assert.match(found[3].message, /own style/u);
  assert.match(found[4].message, /4 diagrams\. The limit is 2/u);
  assert.deepEqual(lines(found), [6, 11, 26, 32, 26]);
});

test("diagram reports an id that an edge uses before a later line gives it a label", () => {
  const source = [
    "flowchart LR",
    '  main["src/index.ts"] -->|"import formatPrice"| bPrice',
    '  subgraph barrel["src/lib/index.ts"]',
    '    bPrice["formatPrice"]',
    "  end",
  ].join("\n");
  const problems = flowchartLabelProblems(source);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 4);
  assert.match(problems[0].message, /node "bPrice" gets its label after line 2 uses it/u);
  const text = page(mermaid(source));
  assert.deepEqual(lines(checkDiagrams("concepts/a.mdx", text)), [10]);
});

test("diagram accepts nodes defined before their edges, a relabel and ids that never get a label", () => {
  const source = [
    "flowchart TD",
    '  a["Agent edits code"]',
    '  b{"Verdict?"}',
    "  a --> b",
    '  b -->|fail| a["Agent edits code"]',
    "  b -- pass --> done",
    "  x --> y",
  ].join("\n");
  assert.deepEqual(flowchartLabelProblems(source), []);
});

test("diagram reports markup characters in a label and a long subgraph title", () => {
  const source = [
    "flowchart TD",
    '  lib["lib: src/lib/**"]',
    '  run["safe_to_delete"]',
    "  code[`fallow`]",
    '  lib -->|"a *b*"| run',
    '  subgraph codegen["tools/codegen is not a workspace"]',
    '    gen["index.js"]',
    "  end",
    '  subgraph ok["packages/web app"]',
    "  end",
  ].join("\n");
  const problems = flowchartLabelProblems(source);
  assert.deepEqual(
    problems.map((problem) => problem.line),
    [2, 3, 4, 5, 6],
  );
  assert.match(problems[0].message, /\*, _ or backtick/u);
  assert.match(problems[4].message, /more than 3 words/u);
});

// ---------------------------------------------------------------------------
// bare-flag

test("bare-flag reports a long flag in prose, a table cell, link text and the description", () => {
  const text = [
    "---",
    'title: "Page"',
    'description: "Run it with --quiet."',
    'keywords: ["--production"]',
    "---",
    "",
    "Pass --format json to get JSON.",
    "| `--x` | Implies --score |",
    "See [the --trend option](/cli/health#options).",
  ].join("\n");
  const found = checkBareFlag("cli/a.mdx", text);
  assert.ok(found.every((entry) => entry.rule === "bare-flag"));
  assert.deepEqual(lines(found), [3, 7, 8, 9]);
  assert.match(found[1].message, /--format is outside code/u);
});

test("bare-flag ignores code, link targets, URLs, MDX comments and dashes that are no flag", () => {
  const body = [
    "Use `--quiet` or ``fallow --ci``.",
    "```bash\nfallow dead-code --production\n```",
    "Read [the guide](/cli/audit?x=--base) or https://example.com/a--b.",
    "{/* generated:start cli-options --x */}",
    "A range of 2--3, a re-export, -5, x -- y and a--b.",
  ].join("\n");
  assert.deepEqual(checkBareFlag("guides/a.mdx", page(body)), []);
});

// ---------------------------------------------------------------------------
// term-link

const linkTerms = termsOf(["entry point", "concepts/entry-points"], ["config file", "configuration/overview"], ["rule", "concepts/findings"]);
const termLinkLines = (pages) => checkTermLinks(linkTerms, pagesOf(pages)).map(({ path, line, message }) => [path, line, message.slice(0, 40)]);

test("term-link accepts a link in the paragraph of the first use or before it", () => {
  assert.deepEqual(
    termLinkLines({
      "guides/same.mdx": page("Start at an entry point.\nSee [entry points](/concepts/entry-points#kinds)."),
      "guides/before.mdx": page("Read [the concept](/concepts/entry-points/).\n\nEach entry point counts."),
      "concepts/entry-points.mdx": page("An **entry point** is a file. Set it in the config file, see [config](/configuration/overview)."),
    }),
    [],
  );
});

test("term-link reports a first use without a link, and a link only in a later paragraph", () => {
  assert.deepEqual(
    termLinkLines({
      "guides/task.mdx": page("Intro.\n\nEach entry point counts.\n\nSee [entry points](/concepts/entry-points)."),
      "start/first.mdx": page("Edit the config files."),
      "integrations/ci.mdx": page("Each entry point counts."),
    }),
    [
      ["guides/task.mdx", 8, 'The first use of "entry point" has no li'],
      ["start/first.mdx", 6, 'The first use of "config file" has no li'],
      ["integrations/ci.mdx", 6, 'The first use of "entry point" has no li'],
    ],
  );
});

test("term-link skips code, headings, link targets, tags, ambiguous words and pages outside the term-link scopes", () => {
  assert.deepEqual(
    termLinkLines({
      "guides/code.mdx": page("## Entry point\n\nRun `entry point`.\n\n```md\nentry point\n```\n\n<Card title=\"entry point\" href=\"/x/entry-point\">x</Card>\n\nA business rule. A [file](/entry-point-list)."),
      "reference/exit-codes.mdx": page("Each entry point counts."),
      "guides/word.mdx": page("The entry pointers and config filesystem stay."),
    }),
    [],
  );
});

test("term-link checks the hand-written prose of cli and configuration pages, and skips a generated block", () => {
  const generated = (body) => `{/* generated:start cli-options dupes */}\n${body}\n{/* generated:end */}`;
  assert.deepEqual(
    termLinkLines({
      "cli/dupes.mdx": page("Each entry point counts."),
      "configuration/rules.mdx": page(`${generated("Set the config file.")}\n\nEach entry point counts.`),
      "cli/audit.mdx": page(`${generated("See [owner](/concepts/entry-points).")}\n\nEach entry point counts.`),
      "cli/indented.mdx": page("  {/* generated:start cli-options x */}\nEach entry point counts.\n  {/*  generated:end  */}  \n\nA prose line."),
    }),
    [
      ["cli/dupes.mdx", 6, 'The first use of "entry point" has no li'],
      ["configuration/rules.mdx", 10, 'The first use of "entry point" has no li'],
      ["cli/audit.mdx", 10, 'The first use of "entry point" has no li'],
    ],
  );
});

test("term-link reads a URL line, CRLF, wide characters and a line break inside a term in the right paragraph", () => {
  const owner = "[owner](/concepts/entry-points)";
  assert.deepEqual(
    termLinkLines({
      "guides/url.mdx": page(`Each entry point counts.\nhttps://example.com\nSee ${owner}.`),
      "guides/crlf.mdx": page(`Each entry\npoint counts.\n\nSee ${owner}.`.replace(/\n/gu, "\r\n")),
      "guides/emoji.mdx": page(`{/* ${"\u{1F642}".repeat(40)} */}\n\nAn entry point. See ${owner}.`),
      "guides/split.mdx": page("Use entry\n\npoint."),
    }),
    [["guides/crlf.mdx", 6, 'The first use of "entry point" has no li']],
  );
});

test("term-link ignores a link in an MDX comment or a tilde fence, and reads plurals of -sis and -ex terms", () => {
  const terms = termsOf(["entry point", "concepts/entry-points"], ["type-aware analysis", "analysis/type-aware"], ["maintainability index", "analysis/health"]);
  const found = checkTermLinks(terms, pagesOf({
    "guides/hidden.mdx": page("{/* [owner](/concepts/entry-points) */}\n\n~~~md\n[owner](/concepts/entry-points)\n~~~\n\nEach entry point counts."),
    "guides/plural.mdx": page("Compare maintainability indices and type-aware analyses."),
  }));
  assert.deepEqual(found.map(({ path, line }) => [path, line]), [["guides/hidden.mdx", 12], ["guides/plural.mdx", 6], ["guides/plural.mdx", 6]]);
});

test("term-link reads a longer term first, and a short form after it has the meaning of the longer term up to the next section", () => {
  const terms = termsOf(["verdict", "concepts/changed-code"], ["review verdict", "concepts/findings"]);
  const found = checkTermLinks(terms, pagesOf({
    "cli/qualified.mdx": page("Write a [review verdict](/concepts/findings).\n\nEach verdict has a reason."),
    "cli/bare-first.mdx": page("Each verdict counts.\n\nWrite a [review verdict](/concepts/findings)."),
    "cli/only-long.mdx": page("Write review verdicts."),
    "guides/both.mdx": page("The [verdict](/concepts/changed-code) is `fail`. Each review verdict counts."),
    "guides/next-section.mdx": page("Write a [review verdict](/concepts/findings).\n\n### Matching\n\nEach verdict matches.\n\n## Audit\n\nRun fallow audit. Its verdict is fail."),
  }));
  assert.deepEqual(found.map(({ path, line, message }) => [path, line, message.slice(0, 40)]), [
    ["cli/bare-first.mdx", 6, 'The first use of "verdict" has no link t'],
    ["cli/only-long.mdx", 6, 'The first use of "review verdict" has no'],
    ["guides/both.mdx", 6, 'The first use of "review verdict" has no'],
    ["guides/next-section.mdx", 14, 'The first use of "verdict" has no link t'],
  ]);
});
