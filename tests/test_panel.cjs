const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../custom_components/lego_tracker/panel/lego-tracker-panel.js"), "utf8");

function panelFor(events) {
  let Panel;
  const context = vm.createContext({
    HTMLElement: class {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    customElements: { get: () => undefined, define: (_name, cls) => { Panel = cls; } },
  });
  vm.runInContext(source, context);
  // Exercise the real timeline and renderContent HTML sink without browser lifecycle hooks.
  const panel = Object.create(Panel.prototype);
  const content = {};
  panel.state = { section: "deals", sub: { deals: "today" }, data: { events, retailers: {} } };
  panel.shadowRoot = { getElementById: () => content };
  panel.vToday = panel.timeline;
  panel.bindContent = panel.hookCharts = panel.tickManual = () => {};
  return { panel, content, context };
}

let nextSet = 10281;
function event(kind, setNumber = String(nextSet++)) {
  return { kind, set_number: setNumber, name: "Bonsai", price: 30, ts: 1700000000 };
}

test("stored event kinds cannot inject HTML through renderContent", () => {
  const { panel, content } = panelFor([
    event('<img src=x onerror="alert(1)">'),
    event("<svg onload='alert(2)'></svg>"),
    event("future_kind & details"),
  ]);
  panel.renderContent();
  assert.ok(content.innerHTML.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(content.innerHTML.includes("&lt;svg onload=&#39;alert(2)&#39;&gt;&lt;/svg&gt;"));
  assert.ok(content.innerHTML.includes("future_kind &amp; details"));
  assert.doesNotMatch(content.innerHTML, /<(?:img|svg)\b/i);
});

test("supported event kinds keep their labels and icons", () => {
  const { panel, content } = panelFor([event("is_all_time_low"), event("high_discount"), event("target_hit")]);
  panel.renderContent();
  for (const label of ["🔻", "lowest price ever", "🏷️", "high discount", "🎯", "target price reached", "Bonsai"]) {
    assert.ok(content.innerHTML.includes(label));
  }
});

test("every set is one line under Recent deals, with everything it reached", () => {
  const newest = { ...event("is_all_time_low", "10311"), kinds: ["is_all_time_low", "high_discount"], price: 25 };
  const { panel, content } = panelFor([newest, event("high_discount", "10311"), event("target_hit", "42143")]);
  panel.renderContent();
  assert.equal((content.innerHTML.match(/data-set="10311"/g) || []).length, 1);
  assert.equal((content.innerHTML.match(/data-set="42143"/g) || []).length, 1);
  assert.ok(content.innerHTML.includes("🔻🏷️") && content.innerHTML.includes("lowest price ever · high discount"));
});

test("lines of earlier versions for the same set and price are merged into one", () => {
  const atl = { ...event("is_all_time_low", "10305"), price: 30 }, disc = { ...event("high_discount", "10305"), price: 30 };
  const older = { ...event("target_hit", "10305"), price: 45 };
  const { panel, content } = panelFor([disc, atl, older]);
  panel.renderContent();
  assert.equal((content.innerHTML.match(/data-set="10305"/g) || []).length, 1);
  assert.ok(content.innerHTML.includes("high discount · lowest price ever"));
  assert.ok(!content.innerHTML.includes("target price reached"));     // another price: not this line
});

test("event labels are escaped after translation", () => {
  const { panel, content, context } = panelFor([event("high_discount")]);
  vm.runInContext('DICT = { "high discount": "Discount <special> & savings" }', context);
  panel.renderContent();
  assert.ok(content.innerHTML.includes("Discount &lt;special&gt; &amp; savings"));
  assert.doesNotMatch(content.innerHTML, /<special>/);
});

test("shop table preserves the suspicious-price approval button and its set number", () => {
  const { panel } = panelFor([]);
  panel.state.data.retailers = { bol: "bol.com" };
  panel.mLeft = () => 0;
  const html = panel.shopTableHtml({
    set_number: "10281",
    offers: { bol: { label: "bol.com", price: 30, suspect: { price: 5 } } },
  });
  assert.match(html, /class="btn sm apprb"/);
  assert.match(html, /data-anum="10281"/);
  assert.match(html, /data-arid="bol"/);
  assert.match(html, /Approve/);
});
