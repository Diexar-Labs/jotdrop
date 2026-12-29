// Phase O2 of plan-gelijk-trekken-met-joplin: the small board points that Joplin already has, in the Obsidian plugin.
// One block per point; each fails without its change. Reads styles.css and the sources (ROOT may point elsewhere, for
// a mutation run).
const fs = require("fs");
const path = require("path");

const root = process.env.ROOT || path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const css = read("styles.css");
const view = read("src/view.ts");
const i18n = read("src/i18n.ts");
const duplicates = read("src/duplicates.ts");

const errors = [];
const check = (point, ok, what) => { if (!ok) errors.push(`${point}: ${what}`); };

/** The body of the rule with exactly this selector (the selector list as written in styles.css). */
function rule(selector) {
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) return null;
  const start = css.indexOf("{", at) + 1;
  return css.slice(start, css.indexOf("}", start));
}
const has = (selector, ...props) => { const body = rule(selector); return body !== null && props.every((p) => body.includes(p)); };

// Row 33: a tag or label on a card stays on one line, cut with "…", the whole name in its tooltip.
check("row 33", has(".jotdrop-card-tag", "max-width: 100%", "overflow: hidden", "text-overflow: ellipsis", "white-space: nowrap"), "card tag chip is not cut on one line");
check("row 33", has(".jotdrop-card-label-text", "min-width: 0", "overflow: hidden", "text-overflow: ellipsis"), "label name in a card chip is not cut");
check("row 33", /createSpan\(\{ cls: "jotdrop-card-label-text", text: name \}\)/.test(view) && /jotdrop-card-label", attr: \{[^}]*title: name/.test(view), "label chip on a card has no tooltip with its name");
check("row 33", /cls: "jotdrop-card-tag", text: `#\$\{tag\}`, attr: \{[^}]*title: `#\$\{tag\}`/.test(view), "tag chip on a card has no tooltip with its name");

// Row 31: a long tag or label in the row above the board is cut with "…"; the Paper drawer chip is not.
check("row 31", has(".jotdrop-filter-chip:not(.jotdrop-paper-chip)", "max-width: min(100%, 16em)"), "filter chip has no width limit");
check("row 31", has(".jotdrop-filter-chip > span.jotdrop-filter-chip-label", "min-width: 0", "overflow: hidden", "text-overflow: ellipsis", "white-space: nowrap"), "name in a filter chip is not cut");
check("row 31", /jotdrop-filter-chip\$\{isSelected \? " is-selected" : ""\}`,\n\s*attr: \{ title: `#\$\{tag\}` \}/.test(view), "tag filter chip has no tooltip");
check("row 31", /jotdrop-filter-chip jotdrop-filter-chip-label\$\{isSelected \? " is-selected" : ""\}`,\n\s*attr: \{ title: label\.name \}/.test(view), "label filter chip has no tooltip");

// Row 48: on a phone the cards go almost to the edge.
check("row 48", has('.is-phone .workspace-leaf-content[data-type="jotdrop-view"] > .view-content.jotdrop-view', "padding-left: 10px", "padding-right: 10px"), "no 10 px edge on a phone");

// Row 25: Find duplicates says in which folder each note is. Runs the two lines of duplicates.ts.
{
  const lines = duplicates.split("\n").filter((l) => /^const (folderOf|when) = /.test(l)).map((l) => l.replace(/\(note: AiNote\): string/, "(note)"));
  let shown = [];
  try {
    // eslint-disable-next-line no-new-func
    const when = new Function(`${lines.join("\n")}\nreturn when;`)();
    shown = [when({ id: "Mini Notes/Archive/Dubbel.md", updatedAt: "" }), when({ id: "Dubbel.md", updatedAt: "" })];
  } catch (e) { shown = [String(e)]; }
  check("row 25", shown[0] === "in Mini Notes/Archive, no edit date", `a note in a folder shows "${shown[0]}"`);
  check("row 25", shown[1] === "no edit date", `a note at the top of the vault shows "${shown[1]}"`);
}

// Row 4: "Back to the top" once the board has scrolled more than a screen, in the pane beside what scrolls.
check("row 4", /this\.toTopEl = this\.containerEl\.createEl\("button", \{\n\s*cls: "jotdrop-to-top",/.test(view), "no arrow button in the pane");
check("row 4", /"aria-label": t\("action_back_to_top"\), title: t\("action_back_to_top"\)/.test(view), "the arrow has no words for a screen reader");
check("row 4", /this\.toTopEl\.addEventListener\("click", \(\) => root\.scrollTo\(\{ top: 0 \}\)\)/.test(view), "the arrow does not go to the top");
check("row 4", /registerDomEvent\(root, "scroll", \(\) => this\.updateToTop\(\)/.test(view) && /toggleClass\("is-shown", scroller\.scrollTop > scroller\.clientHeight\)/.test(view), "the arrow does not follow the scroll");
check("row 4", has(".jotdrop-to-top", "position: absolute", "visibility: hidden", "opacity: 0") && has(".jotdrop-to-top.is-shown", "visibility: visible", "opacity: 1"), "the arrow is not hidden at the top and shown further down");
check("row 4", (i18n.match(/action_back_to_top: "/g) || []).length === 2, "the words are not in English and Dutch");
check("row 4", has(".is-phone.is-floating-nav .jotdrop-to-top", "bottom: calc(var(--navbar-height, 52px) + var(--navbar-bottom-offset, 12px) + 12px)"), "on a phone the arrow lies under Obsidian's floating navigation bar");

// "1 selected" on one line on a phone: the count gives way, the buttons keep their room.
check("1 selected", has(".jotdrop-selection-toolbar", "flex-wrap: nowrap"), "the selection bar wraps");
check("1 selected", has(".jotdrop-selection-count", "min-width: 0", "white-space: nowrap", "text-overflow: ellipsis"), "the count can wrap onto two lines");

// Rows 15 and 16: a press beside an open menu, or on its own button, only closes it.
check("rows 15, 16", (view.match(/\.showAtMouseEvent\(/g) || []).length === 1 && (view.match(/this\.showMenu\(menu, /g) || []).length >= 5, "not every board menu opens through showMenu");
check("rows 15, 16", /private showMenu\(menu: Menu, event: MouseEvent\): void \{\n\s*this\.openMenu = menu;\n\s*menu\.onHide\(\(\) => \{ if \(this\.openMenu === menu\) this\.openMenu = null; \}\);/.test(view), "showMenu does not keep track of the open menu");
check("rows 15, 16", /const menu = this\.openMenu;\n\s*this\.closingPress = player \|\| !!menu;/.test(view) && /menu\?\.hide\(\);/.test(view), "a press does not close the open menu by itself");

// Row 20: the cross in the search box stays while there is text.
check("row 20", /cls: "jotdrop-search-clear",\n\s*attr: \{ type: "button", "aria-label": t\("action_clear_search"\)/.test(view), "no own cross in the search box");
check("row 20", /this\.searchClearEl\.toggleClass\("is-shown", this\.searchEl\.value !== ""\)/.test(view), "the cross does not follow the text");
check("row 20", /this\.searchClearEl\?\.removeClass\("is-shown"\)/.test(view), "clearing the filters leaves the cross");
check("row 20", has(".jotdrop-search-clear", "display: none") && has(".jotdrop-search-clear.is-shown", "display: inline-flex"), "the cross is not shown with text only");

// Row 29: the board comes back from a note where it was: cards out of view keep their height, photos their size.
check("row 29", /contain-intrinsic-size: auto var\(--jotdrop-card-h, 180px\)/.test(css), "a card out of view does not keep its height");
check("row 29", /this\.rememberCardHeights\(\);[\s\S]{0,400}this\.gridEl\.empty\(\);/.test(view), "the heights are not read before the grid is emptied");
check("row 29", /cardEl\.style\.setProperty\("--jotdrop-card-h", `\$\{height\}px`\)/.test(view), "a new card does not get its old height");
check("row 29", /getBoundingClientRect\(\)\.height - frame/.test(view), "the height is not the exact height inside padding and border");
check("row 29", /img\.src = current\.resourcePath;\n\s*this\.keepPhotoSize\(img\);/.test(view) && /img\.src\.split\("\?"\)\[0\]/.test(view), "a photo does not keep its size");

// Row 51: on a card with a photo, paper, tape and photo turn about the same point.
check("row 51", has(".jotdrop-card.has-cover :is(.jotdrop-card-paper, .jotdrop-card-tape)", "transform-origin: center top"), "the paper of a card with a photo does not turn about its top edge");
check("row 51", has(".jotdrop-card.has-cover :is(.jotdrop-card-thumbnail, .jotdrop-card-voice-banner)", "transform-origin: center -1px"), "the photo does not turn about the paper's top edge");
check("row 51", /if \(cardPhoto \|\| cardDrawing \|\| audioBasename\) cardEl\.addClass\("has-cover"\);/.test(view), "a card with a photo is not marked");

// The filter bar: a label has a chip only when a card on this board has it, with the number of those cards, and the chips
// stay on one line behind "+N more". Runs the two functions of view.ts on made-up cards and widths.
{
  const { transformSync } = require("esbuild");
  const run = (code, name) => new Function("t", `${transformSync(code, { loader: "ts" }).code}; return ${name};`)((key, n) => (key === "tag_overflow_more" ? `+${n} more` : key));
  const cut = (from, to) => { const at = view.indexOf(from); if (at < 0) throw new Error(`view.ts has no ${from.trim()}`); return view.slice(at, view.indexOf(to, at) + to.length); };

  const count = run(cut("function computeLabelFrequency(", "\n}\n"), "computeLabelFrequency");
  const cards = [["Work", "work"], ["WORK", "Home"], []].map((labels) => ({ meta: { labels } }));
  check("filter bar", JSON.stringify([...count(cards)]) === '[["work",2],["home",1]]', "the cards with a label are counted wrong");
  check("filter bar", /const counted = this\.showArchive \? cards : cards\.filter\(\(c\) => !c\.archived\);/.test(view) && /labelFreq = computeLabelFrequency\(counted\);/.test(view) && /\.filter\(\(label\) => label\.count > 0 \|\| this\.hasLabelSelected\(label\.name\)\)/.test(view), "a label without a card on the board has a chip, a chosen one has none, or archived cards are in the numbers");

  const Bar = run(`class Bar { ${cut("  private fitFilterBar(): void {", "\n  }\n")} }`, "Bar");
  const el = (width, cls = [], dataset = {}) => {
    const classes = new Set(cls);
    return { dataset, classes, attrs: {}, text: "", instanceOf: () => true, getBoundingClientRect: () => ({ width }),
      hasClass: (c) => classes.has(c), addClass: (c) => classes.add(c), removeClass: (c) => classes.delete(c),
      setText(text) { this.text = text; }, setAttribute(name, value) { this.attrs[name] = value; } };
  };
  const fit = (room, chips, open = false, beside = []) => {
    const list = { children: chips }, more = el(54);
    Object.assign(Object.create(Bar.prototype), { filterListEl: list, filterMoreEl: more, filterBarEl: { clientWidth: room, children: [list, more, ...beside] }, filtersOpen: open }).fitFilterBar();
    return `${chips.map((chip) => (chip.classes.has("is-hidden") ? "-" : "x")).join("")} ${more.classes.has("is-hidden") ? "" : more.text}`.trim();
  };
  global.HTMLElement ??= class {};
  const chips = (n, chosen = -1) => Array.from({ length: n }, (_, i) => el(94, i === chosen ? ["is-selected"] : []));
  const is = (got, want, what) => check("filter bar", got === want, `${what}: ${got} instead of ${want}`);
  is(fit(600, chips(6)), "xxxxxx", "chips that fit all show, without a button");
  is(fit(560, chips(6)), "xxxxx- +1 more", "the last chip waits");
  is(fit(540, chips(6)), "xxxx-- +2 more", "there is room for the button itself");
  is(fit(560, chips(6, 5)), "xxxx-x +1 more", "a chosen chip never waits");
  is(fit(560, chips(6), false, [el(94)]), "xxxx-- +2 more", "there is room for Clear filter");
  is(fit(560, [...chips(6), el(74, [], { more: "12" })]), "xxxxx-- +13 more", "the tags behind their own chip count too");
  is(fit(560, chips(6), true), "xxxxxx filter_show_less", "an open bar shows every chip");
  const all = () => [0, 1].map(() => el(94, ["is-selected"]));
  is(fit(150, all()), "xx", "without a chip that can wait there is no button");
  is(fit(150, all(), true), "xx", "nor in an open bar");
  is(fit(0, chips(6)), "xxxxxx", "a hidden bar is left alone");
  check("filter bar", has(".jotdrop-filter-chip.is-hidden", "display: none"), "a waiting chip still shows");
  check("filter bar", has(".jotdrop-filter-bar", "flex-wrap: wrap"), "the buttons take width from the chips of an open bar");
  check("filter bar", /toggleClass\("is-hidden", !chosen && !this\.filterListEl\.childElementCount\)/.test(view), "Clear filter goes with the empty bar while a filter is on");
}

if (errors.length) {
  console.error(`Board points check failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log("Board points check passed: rows 4, 15, 16, 20, 25, 29, 31, 33, 48, 51, the filter bar and '1 selected'.");
