"""Synthetic Obsidian DOM preview: no vault, server, account or production data."""
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BUILD = """
require('esbuild').build({stdin:{contents:'export {checklistPreviewRows,previewPlain,renderInlinePreview,wrapTaskText} from "./src/metadata.ts"; export {cardPreview,tagOnly} from "./cloud/shared/card-preview.mjs"; export {cardTable} from "./cloud/shared/format-dom.mjs";',resolveDir:process.cwd()},bundle:true,write:false,format:'iife',globalName:'Preview',plugins:[{name:'obsidian-stub',setup(build){build.onResolve({filter:/^obsidian$/},()=>({path:'obsidian',namespace:'stub'}));build.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const getLanguage=()=>"en";'}));}}]}).then(r=>process.stdout.write(r.outputFiles[0].text));
"""
bundle = subprocess.check_output(["node", "-e", BUILD], cwd=ROOT, text=True, encoding="utf-8")
css = (ROOT / "styles.css").read_text(encoding="utf-8")
with sync_playwright() as p:
    browser = p.chromium.launch(channel="msedge")
    try:
        page = browser.new_page(viewport={"width": 1200, "height": 1000})
        page.set_content('<style>body{font:16px Arial;background:#fbf8f1;--background-secondary:#fff;--background-modifier-border:#e2d9c3;--text-normal:#14213d;--text-muted:#56607a;--text-faint:#8a8f9c;--interactive-accent:#315fb4}article{width:260px;margin:16px}button{background:transparent;border:1px solid #e2d9c3;border-radius:6px}</style><style>' + css + '</style><main class="jotdrop-view"></main>')
        page.add_script_tag(content=bundle)
        page.evaluate("""() => {
          const make=(tag,opts={},ns)=>{const el=ns?document.createElementNS(ns,tag):document.createElement(tag);if(opts.cls)el.setAttribute('class',opts.cls);if(opts.text)el.textContent=opts.text;for(const [k,v] of Object.entries(opts.attr||{}))el.setAttribute(k,v);return el;};
          HTMLElement.prototype.appendText=function(text){this.append(document.createTextNode(text));};
          HTMLElement.prototype.createEl=function(tag,opts){const el=make(tag,opts);this.append(el);return el;};
          HTMLElement.prototype.createSpan=function(opts){return this.createEl('span',opts);};
          HTMLElement.prototype.hasClass=function(cls){return this.classList.contains(cls);};
          // Obsidian's own type test (used by wrapTaskText since 0.31.7); missing here, this check failed from 21 Nov on.
          Node.prototype.instanceOf=function(type){return this instanceof type;};
          Element.prototype.createSvg=function(tag,opts){const el=make(tag,opts,'http://www.w3.org/2000/svg');this.append(el);return el;};
          window.createSpan=opts=>make('span',opts);
          window.showPreview=(name,body)=>{
            const card=make('article',{cls:'jotdrop-card'}); card.dataset.name=name;
            card.append(make('span',{cls:'jotdrop-card-paper'}));
            card.append(make('h3',{cls:'jotdrop-card-title',text:`Synthetic ${name}`}));
            const host=make('div',{cls:'jotdrop-card-preview'});card.append(host);document.querySelector('main').append(card);
            const rows=Preview.checklistPreviewRows(body);
            Preview.cardPreview(host,rows,{isTask:r=>r.index!==undefined,isChecked:r=>Boolean(r.checked),isMeta:r=>Preview.tagOnly(r.text),level:r=>r.level??0,atomic:r=>Boolean(r.table),render:(r,asText)=>{
              if(r.table)return Preview.cardTable(document,r.table,{plain:Preview.previewPlain});
              const el=make('div',{cls:r.index===undefined||asText?'jotdrop-preview-line':'jotdrop-preview-task'});
              if(r.level)el.classList.add(`jotdrop-level-${r.level}`);
              if(r.index===undefined||asText)el.textContent=r.text;else{Preview.renderInlinePreview(el,r.text,r.index);Preview.wrapTaskText(el);el.querySelector('.jotdrop-task-text').dataset.previewTaskText='';el.querySelector('button').setAttribute('aria-label',r.text.slice(2));}
              return el;
            },countLabel:(more,checked)=>more&&checked?`+${more+checked} more (${checked} checked)`:more?`+${more} more`:`+ ${checked} checked ${checked===1?'item':'items'}`});
          };
        }""")
        def state(card):
            host = card.locator(".jotdrop-card-preview")
            return {k: host.get_attribute(f"data-{k}") for k in ["mode", "visible-tasks", "hidden-tasks", "checked-tasks"]}

        # #41 (plan lagere kaarten, R1/R4): a card has no button any more; when there is more, one small line says so.
        def sign(card):
            line = card.locator(".compact-preview-controls")
            return None if line.count() == 0 or line.evaluate("el=>el.hidden") else line.text_content()

        def no_buttons(card):
            return card.locator(".compact-preview-controls button, [data-preview-action]").count() == 0

        def card_rows(card):
            return card.locator(".jotdrop-card-preview > *").evaluate_all("els=>els.map(el=>el.textContent)")

        # Like Keep: up to 10 open tasks at once, no More/Less; checked ones fold into "+ N checked items".
        for count in [1, 5, 10, 11, 12, 100]:
            body = "# Title\n" + "\n".join(f"- [ ] task {i + 1}" for i in range(count))
            page.evaluate("([name,body])=>showPreview(name,body)", [str(count), body])
            card = page.locator(f'[data-name="{count}"]')
            assert state(card) == {"mode": "checklist", "visible-tasks": str(min(count, 10)), "hidden-tasks": str(max(0, count - 10)), "checked-tasks": "0"}, (count, state(card))
            assert no_buttons(card), count
            assert sign(card) == (f"+{count - 10} more" if count > 10 else None), (count, sign(card))
        page.evaluate("body=>showPreview('checked',body)", "# Title\n" + "\n".join(f"- [{'x' if i % 2 else ' '}] task {i + 1}" for i in range(15)))
        card = page.locator('[data-name="checked"]')
        assert state(card) == {"mode": "checklist", "visible-tasks": "8", "hidden-tasks": "0", "checked-tasks": "7"}, state(card)
        # Original writer indices survive the reordering: open task 15 is checklist item 14.
        assert card.locator('button[data-checklist-index="14"]').count() == 1
        assert card.locator('button[data-checklist-index="1"]').count() == 0
        assert sign(card) == "+ 7 checked items" and no_buttons(card), sign(card)
        # The line is small, grey and on the right, 6 px under the tasks, and part of the card (no button).
        look = card.locator(".compact-preview-controls").evaluate("el=>{const s=getComputedStyle(el),last=el.previousElementSibling.lastElementChild;return {align:s.textAlign,pad:s.paddingTop,size:parseFloat(s.fontSize),body:parseFloat(getComputedStyle(el.previousElementSibling).fontSize),gap:Math.round(el.getBoundingClientRect().top-el.previousElementSibling.getBoundingClientRect().bottom),color:s.color,text:getComputedStyle(last).color}}")
        assert look["align"] == "right" and look["pad"] == "6px" and look["size"] < look["body"] and look["gap"] == 0 and look["color"] != look["text"], look
        # Open and checked tasks both hidden: one line, mrjo118's form (choice 2 = A).
        page.evaluate("body=>showPreview('both',body)", "# Title\n" + "\n".join(f"- [ ] open {i + 1}" for i in range(12)) + "\n" + "\n".join(f"- [x] done {i + 1}" for i in range(3)))
        both = page.locator('[data-name="both"]')
        assert state(both) == {"mode": "checklist", "visible-tasks": "10", "hidden-tasks": "2", "checked-tasks": "3"}, state(both)
        assert sign(both) == "+5 more (3 checked)" and no_buttons(both), sign(both)
        page.evaluate("body=>showPreview('plain',body)", "# Title\nPlain text")
        assert state(page.locator('[data-name="plain"]'))["mode"] == "text"
        # Tasks and other text make a mixed card (design kaarten-en-lijsten, part 5): the note's own order, real boxes.
        page.evaluate("body=>showPreview('mixed',body)", "# Title\nIntro\n- [ ] A\n- [x] B\nOutro")
        mixed = page.locator('[data-name="mixed"]')
        assert state(mixed) == {"mode": "mixed", "visible-tasks": "2", "hidden-tasks": "0", "checked-tasks": "0"}, state(mixed)
        assert mixed.locator("button[data-checklist-index]").count() == 2
        assert mixed.locator('button[data-checklist-index="1"]').text_content() == "☑"
        rows = mixed.locator(".jotdrop-card-preview > *").evaluate_all("els=>els.map(el=>el.textContent.replace(/[☐☑]/,'').trim())")
        assert rows == ["Intro", "A", "B", "Outro"], rows
        # Levels: 3 on the card, deeper items stay on the third; bullets show as •.
        page.evaluate("body=>showPreview('levels',body)", "# Title\nIntro\n- [ ] top\n\t- [ ] sub\n\t\t- [x] deeper\n\t\t\t- [ ] deepest\n- bullet\n\t1. number")
        levels = page.locator('[data-name="levels"]')
        classes = levels.locator(".jotdrop-card-preview > *").evaluate_all("els=>els.map(el=>[...el.classList].filter(c=>c.startsWith('jotdrop-level-')).join(''))")
        assert classes == ["", "", "jotdrop-level-1", "jotdrop-level-2", "jotdrop-level-2", "", "jotdrop-level-1"], classes
        lefts = levels.locator(".jotdrop-card-preview > *").evaluate_all("els=>els.map(el=>Math.round(el.getBoundingClientRect().left))")
        assert lefts[1] < lefts[2] < lefts[3] == lefts[4] and lefts[5] == lefts[1] and lefts[6] == lefts[2], lefts
        assert levels.locator(".jotdrop-card-preview > *").nth(5).text_content() == "• bullet"
        # A checklist card keeps a ticked task with an open sub-task, struck through, above it.
        page.evaluate("body=>showPreview('heads',body)", "# Title\n- [x] pack\n\t- [x] socks\n\t- [ ] charger\n- [x] done")
        heads = page.locator('[data-name="heads"]')
        assert state(heads) == {"mode": "checklist", "visible-tasks": "2", "hidden-tasks": "0", "checked-tasks": "2"}, state(heads)
        assert heads.locator('button[data-checklist-index="0"]').text_content() == "☑"
        # A line of only hashtags and a link-preview marker are no text: still a checklist.
        page.evaluate("body=>showPreview('tagged',body)", "# Title\n- [ ] milk\n- [ ] bread\n\n#groceries #shop\n<!-- jotdrop-preview: pending -->")
        assert state(page.locator('[data-name="tagged"]'))["mode"] == "checklist"
        page.evaluate("body=>showPreview('article',body)", "# Title\n" + "Article sentence. " * 300 + "\n- [ ] A\n- [ ] B\n- [x] C")
        card = page.locator('[data-name="article"]')
        # mrjo118's case: the text keeps the text card's room and the card counts the tasks behind it; a mixed card
        # counts its hidden ticked tasks the same way (review point 1 of PR #43).
        assert state(card) == {"mode": "mixed", "visible-tasks": "0", "hidden-tasks": "2", "checked-tasks": "1"}, state(card)
        assert card.locator("button[data-checklist-index]").count() == 0
        assert sign(card) == "+3 more (1 checked)" and no_buttons(card), sign(card)
        assert card.locator(".jotdrop-card-preview").evaluate("el=>el.getBoundingClientRect().height") <= 200.5
        # In view first: an off-screen card skips its rendering (content-visibility) and has no inner text.
        card.scroll_into_view_if_needed()
        page.wait_for_function("()=>document.querySelector('[data-name=\"article\"] .jotdrop-card-preview').innerText.length > 0")
        intro = card.locator(".jotdrop-card-preview").inner_text()
        assert intro.startswith("Article sentence.") and intro.endswith("…"), intro[-60:]
        # Text that does not fit ends in "…" behind its last line, also a short line; nothing else (R4).
        page.evaluate("body=>showPreview('lines',body)", "# Title\n" + "\n".join(f"Line {i + 1}" for i in range(30)))
        lines = page.locator('[data-name="lines"]')
        shown = card_rows(lines)
        assert 3 < len(shown) < 30 and shown[-1] == f"Line {len(shown)}…" and sign(lines) is None and no_buttons(lines), shown
        page.evaluate("body=>showPreview('fits',body)", "# Title\nFirst line\nSecond line")
        assert card_rows(page.locator('[data-name="fits"]')) == ["First line", "Second line"] and sign(page.locator('[data-name="fits"]')) is None
        # #54: a table as the first block is always on the card, whole, with the text under it as far as it fits.
        table = "| Feature | Description | Default | Note |\n|---|---|---|---|\n" + "\n".join(f"| Row {i} | Some text | Off | d |" for i in range(11))
        page.evaluate("body=>showPreview('table54',body)", "# Title\n" + table + "\n\nText under the table.\nSecond line under it.")
        table54 = page.locator('[data-name="table54"]')
        assert table54.locator(".jd-card-table").count() == 1 and card_rows(table54)[-1] == "Second line under it." and sign(table54) is None, card_rows(table54)
        # A table further down that does not fit goes whole, and a line with only "…" says so (plan R4), also after an
        # empty line.
        page.evaluate("body=>showPreview('tablelate',body)", "# Title\n" + "\n".join(f"Before {i + 1}" for i in range(7)) + "\n\n" + table)
        late = page.locator('[data-name="tablelate"]')
        assert late.locator(".jd-card-table").count() == 0 and card_rows(late)[-1] == "Before 7" and sign(late) == "…" and no_buttons(late), (card_rows(late), sign(late))
        # Text, two tasks, then a table past the text's room: the last row on the card is a task, so a line with only
        # "…" stands where the count would be.
        page.evaluate("body=>showPreview('aftertasks',body)", "# Title\n" + "\n".join(f"Intro {i + 1}" for i in range(7)) + "\n- [ ] t1\n- [ ] t2\n" + table)
        aftertasks = page.locator('[data-name="aftertasks"]')
        assert state(aftertasks) == {"mode": "mixed", "visible-tasks": "2", "hidden-tasks": "0", "checked-tasks": "0"}, state(aftertasks)
        assert aftertasks.locator(".jd-card-table").count() == 0 and sign(aftertasks) == "…" and no_buttons(aftertasks), sign(aftertasks)
        # The sizes are fixed (choice 1 = A): a low window shows the same card (#54).
        page.set_viewport_size({"width": 800, "height": 900})
        page.locator("body").evaluate("el=>dispatchEvent(new Event('resize'))")
        page.wait_for_timeout(200)
        tall = {name: (card_rows(page.locator(f'[data-name="{name}"]')), sign(page.locator(f'[data-name="{name}"]'))) for name in ["table54", "100", "article", "lines"]}
        page.set_viewport_size({"width": 800, "height": 320})
        page.locator("body").evaluate("el=>dispatchEvent(new Event('resize'))")
        page.wait_for_timeout(200)
        low = {name: (card_rows(page.locator(f'[data-name="{name}"]')), sign(page.locator(f'[data-name="{name}"]'))) for name in ["table54", "100", "article", "lines"]}
        assert low == tall, (low, tall)
        page.set_viewport_size({"width": 1200, "height": 1000})
        page.evaluate("body=>showPreview('long',body)", "# Title\n" + "\n".join("- [ ] " + ("Unicode café 漢字 🙂 " * 30) for _ in range(11)))
        shots = Path(tempfile.gettempdir()) / "kilo" / "compact-card-checks"
        shots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(shots / "obsidian-desktop.png"), full_page=True)
        for width, height, size in [(390, 844, "16px"), (1200, 900, "32px"), (844, 390, "16px")]:
            page.set_viewport_size({"width": width, "height": height})
            # A zoom or font change resizes the window in the apps; headless Edge after a screenshot only delivers that event.
            page.locator("body").evaluate("(el,size)=>{el.style.fontSize=size;dispatchEvent(new Event('resize'))}", size)
            page.wait_for_timeout(200)
            for host in page.locator(".jotdrop-card-preview").all():
                sizes = host.evaluate("el=>({h:el.offsetHeight,cap:parseFloat(el.style.maxHeight),rows:[...el.querySelectorAll('.jotdrop-preview-task')].map(r=>r.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom)})")
                assert sizes["h"] <= sizes["cap"] + 1, sizes
                assert all(bottom <= 1 for bottom in sizes["rows"]), sizes
            if width == 390:
                page.screenshot(path=str(shots / "obsidian-mobile.png"), full_page=True)
        print("Obsidian synthetic DOM (Keep model, lower cards #41/#54): 1/5/10/11/12/100, no buttons, count line, open and checked, original indices, mixed with boxes and checked count, levels, open sub-task, tag line, article, short last line, table first and late, text after tasks, fixed sizes in a low window, small viewport and 200% text PASS")
    finally:
        browser.close()
