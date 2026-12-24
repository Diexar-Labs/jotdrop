"""Synthetic UI check for an isolated emulator. Never targets a phone.

The default emulator is jd_insets135, which has no account; jd_api35 carries Eric's real one
(check its account first, or turn its network off). Run --seed once (it only adds fixtures that
are missing, never overwrites), choose Use without cloud and Documents/CompactPreviewTest in the
fresh test app, then run without --seed. Requires the verified R8 test APK. Then turn on "Move
checked items to the bottom" in the test app's settings and run with --move.
"""
import argparse
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET

args = argparse.ArgumentParser()
args.add_argument('--serial', default='emulator-5556')
args.add_argument('--seed', action='store_true')
args.add_argument('--move', action='store_true', help='the setting "Move checked items to the bottom" is on')
args.add_argument('--package', default='com.diexar.keepcapture', help='the test app, to bring it back after a restore')
args.add_argument('--avd', default='jd_insets135', help='the emulator the check expects')
options = args.parse_args()
assert options.serial.startswith('emulator-'), 'Refusing a physical device'
adb = Path(os.environ['LOCALAPPDATA']) / 'Android/Sdk/platform-tools/adb.exe'


def run(*command):
    return subprocess.check_output([str(adb), '-s', options.serial, *command])


assert run('emu', 'avd', 'name').decode().splitlines()[0].strip() == options.avd, 'Wrong AVD'
vault = '/sdcard/Documents/CompactPreviewTest'
folder = vault + '/Mini Notes'
FIXTURES = {
    **{f'compact-{count}.md': '\n'.join(f'- [ ] task {i + 1}' for i in range(count)) or 'Plain text' for count in [0, 1, 5, 6, 10, 11, 100]},
    'compact-article.md': 'Article sentence. ' * 300 + '\n- [ ] A\n- [x] B\n- [ ] C',
    'compact-checked.md': '\n'.join(f"- [{'x' if i % 2 else ' '}] chk {i + 1}" for i in range(15)),
    'compact-mixed.md': 'Intro line\n- [ ] MA\n- [x] MB\nOutro',
    'compact-tagged.md': '- [ ] milk\n- [ ] bread\n\n#groceries',
    # Eric's card "ggggh" (17 Nov 2026): tasks, text, a bullet and a numbered list in one note.
    'compact-ggggh.md': 'Shopping:\n- [ ] GA\n- [x] GB\n- Apples\n1. First\n2. Then\nDone',
    'compact-levels.md': '- One\n\t- Two\n\t\t- Three\n\t\t\t- Four\n\nAfter',
    'compact-head.md': '- [x] Suitcase\n\t- [ ] Charger\n- [x] Passport\n- [ ] Bag',
    'compact-move.md': 'Before\n- [ ] MoveA\n- [ ] MoveB\n- [x] MoveC\nAfter',
    # Lower cards (plan lagere kaarten, joplin #41 and #54). mrjo118's note of #54: a table first, text under it.
    'compact-table54.md': '| Feature | Description | Default | Note |\n|---|---|---|---|\n'
                          + '\n'.join(f'| Row {i} | Some text | Off | d |' for i in range(1, 12))
                          + '\n\nText under the table.\nSecond line under the table.',
    # A table further on that does not fit: a line with only "…".
    'compact-tablelate.md': '\n'.join(f'Before {i}' for i in range(1, 9))
                            + '\n\n| Key | Value |\n|---|---|\n' + '\n'.join(f'| k{i} | v{i} |' for i in range(1, 6)),
    # Many short lines: "…" behind the last one on the card, also when it is short.
    'compact-short.md': '\n'.join(f'Short {i}' for i in range(1, 31)),
    # A mixed card counts the ticked tasks it leaves out too (review point 1 of #43).
    'compact-mixhide.md': 'Intro\n' + '\n'.join(f'- [ ] mh {i}' for i in range(1, 12)) + '\n- [x] mh 12\n- [x] mh 13',
    # The end of a mixed card (joplin #70, PR #88): on text "…" behind it, on a task or a table the count under it.
    'compact-endtext.md': '\n'.join(f'- [ ] et {i}' for i in range(1, 11)) + '\nLast text line\n- [ ] et 11\n- [x] et 12',
    # A line with only a link shows as a chip and leaves an empty row on the card: the card does not end on that.
    'compact-endgap.md': '\n'.join(f'- [ ] eg {i}' for i in range(1, 11))
                         + '\nWords before the gap\nhttps://example.invalid/gap\n- [ ] eg 11\n- [ ] eg 12',
    'compact-endlater.md': '- [ ] el 1\n- [ ] el 2\n' + '\n'.join(f'Line {i}' for i in range(1, 9))
                           + '\n\n| Key | Value |\n|---|---|\n' + '\n'.join(f'| k{i} | v{i} |' for i in range(1, 6)),
    'compact-endtable.md': '\n'.join(f'- [ ] eb {i}' for i in range(1, 11))
                           + '\n\n| Key | Value |\n|---|---|\n| k1 | v1 |\n\n- [ ] eb 11\n- [x] eb 12',
    # One long paragraph: the list keeps 280 characters of it, and the card must show that there is more.
    'compact-long.md': ' '.join(f'Long sentence {i} goes on.' for i in range(1, 31)),
    # The same card in the left and the right column is as high in both (#176).
    'compact-twin-a.md': '- [ ] tw 1\n- [ ] tw 2\n- [x] tw 3\n- [x] tw 4\n- [x] tw 5',
    'compact-twin-b.md': '- [ ] tw 1\n- [ ] tw 2\n- [x] tw 3\n- [x] tw 4\n- [x] tw 5',
}


def push(name):
    with tempfile.TemporaryDirectory(prefix='compact-android-') as temp:
        path = Path(temp) / name
        path.write_text(f'# {name[:-3]}\n\n{FIXTURES[name]}\n', encoding='utf-8')
        run('push', str(path), folder + '/' + name)


def restore(name):
    """Puts a fixture back; the app reads its folder again when it comes back to the front."""
    push(name)
    run('shell', 'input', 'keyevent', 'KEYCODE_HOME')
    time.sleep(.5)
    run('shell', 'monkey', '-p', options.package, '-c', 'android.intent.category.LAUNCHER', '1')
    time.sleep(1.5)


if options.seed:
    run('shell', f"mkdir -p '{folder}'")
    for name in FIXTURES:
        if subprocess.run([str(adb), '-s', options.serial, 'shell', 'test', '-e', f"'{folder}/{name}'"]).returncode != 0:
            push(name)
    print('Seeded missing synthetic fixtures only in', folder)
    raise SystemExit()


def snapshot():
    output = run('shell', 'uiautomator', 'dump', '/sdcard/compact-check.xml').decode()
    assert 'dumped to' in output, output
    return ET.fromstring(run('exec-out', 'cat', '/sdcard/compact-check.xml'))


def tap(node):
    left, top, right, bottom = map(int, re.findall(r'\d+', node.attrib['bounds']))
    run('shell', 'input', 'tap', str((left + right) // 2), str((top + bottom) // 2))


def text_node(ui, text):
    return next(node for node in ui.iter('node') if node.get('text') == text)


def search(text):
    ui = snapshot()
    field = next(node for node in ui.iter('node') if node.get('class') == 'android.widget.EditText')
    tap(field)
    run('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
    for _ in range(32):
        run('shell', 'input', 'keyevent', 'KEYCODE_DEL')
    run('shell', 'input', 'text', text)
    run('shell', 'input', 'keyevent', 'KEYCODE_ENTER')
    time.sleep(1)  # a cold R8 app filters later than .3 s
    # An on-screen keyboard covers the lower half of the board; one Back closes it and keeps the search.
    if 'mInputShown=true' in run('shell', 'dumpsys', 'input_method').decode(errors='replace'):
        run('shell', 'input', 'keyevent', 'KEYCODE_BACK')
        time.sleep(.7)
    # The board can keep part of its old scroll offset after a search: back to its top (below the label chips).
    x, start = (bounds(field)[0] + bounds(field)[2]) // 2, bounds(field)[3] + 250
    end = min(start + 600, bounds(next(ui.iter('node')))[3] - 60)
    for _ in range(2):
        run('shell', 'input', 'swipe', str(x), str(start), str(x), str(end), '250')
    time.sleep(.7)
    return snapshot()


def saved_note(name='compact-100.md'):
    return run('exec-out', f"cat '{folder}/{name}'").decode()


def wait_saved(line_index, expected, name='compact-100.md'):
    for _ in range(30):
        saved = saved_note(name)
        lines = saved.splitlines()  # may be read mid-write, so short for a moment
        if len(lines) > line_index and lines[line_index] == expected:
            return saved
        time.sleep(.1)
    raise AssertionError((expected, lines[line_index:line_index + 1]))


def wait_body(name, expected):
    """Waits until the note holds exactly the fixture's title and the body `expected` (line endings as pushed)."""
    for _ in range(40):
        saved = saved_note(name)
        if saved.replace('\r\n', '\n') == f'# {name[:-3]}\n\n{expected}\n':
            return
        time.sleep(.1)
    raise AssertionError((name, expected, saved))


def tasks_in(ui, pattern=r'task \d+'):
    return [node for node in ui.iter('node') if re.fullmatch(pattern, node.get('content-desc') or '')]


def texts(ui):
    return [node.get('text') or '' for node in ui.iter('node')]


def bounds(node):
    return list(map(int, re.findall(r'\d+', node.attrib['bounds'])))


def checked(ui, nodes):
    """The state of each task's box: on the toggle that carries the task's name (#81), or on the toggle around it."""
    parents = {child: parent for parent in ui.iter() for child in parent}
    return [(node if node.get('checkable') == 'true' else parents[node]).get('checked') for node in nodes]


def text_with(ui, text):
    return next(node for node in ui.iter('node') if (node.get('text') or '').startswith(text))


if options.move:
    # "Move checked items to the bottom" is on: a tick on the card moves the task in the note itself, after the pen
    # has struck it through, and the card stays where it is (design kaarten-en-lijsten, part 6).
    ui = search('compact-move')
    card = [node.get('content-desc') for node in tasks_in(ui, r'Move[ABC]')]
    assert card == ['MoveA', 'MoveB', 'MoveC'], card
    top = bounds(text_with(ui, 'Before'))[1]
    tap(tasks_in(ui, 'MoveA')[0])
    wait_body('compact-move.md', 'Before\n- [ ] MoveB\n- [x] MoveA\n- [x] MoveC\nAfter')
    time.sleep(1)
    ui = snapshot()
    assert [node.get('content-desc') for node in tasks_in(ui, r'Move[ABC]')] == ['MoveB', 'MoveA', 'MoveC'], texts(ui)
    assert bounds(text_with(ui, 'Before'))[1] == top, 'the card moved'
    # Unticked, it goes back up above the first ticked one: here it is already there.
    tap(tasks_in(ui, 'MoveA')[0])
    wait_body('compact-move.md', 'Before\n- [ ] MoveB\n- [ ] MoveA\n- [x] MoveC\nAfter')
    restore('compact-move.md')
    # Two quick taps: the second waits for the first to settle, then ticks its own task at its new place.
    ui = search('compact-move')
    (a, b), (c, d) = ((sum(bounds(node)[0::2]) // 2, sum(bounds(node)[1::2]) // 2) for node in [tasks_in(ui, 'MoveA')[0], tasks_in(ui, 'MoveB')[0]])
    # Both taps start in one shell, 0.2 s apart, so the second lands while the first is still settling.
    run('shell', f'input tap {a} {b} & sleep 0.2; input tap {c} {d}; wait')
    wait_body('compact-move.md', 'Before\n- [x] MoveB\n- [x] MoveA\n- [x] MoveC\nAfter')
    restore('compact-move.md')
    # A plain checklist card: the ticked task folds into "+N checked items" as before, and moves in the file.
    ui = search('compact-5')
    tap(tasks_in(ui)[0])
    wait_body('compact-5.md', '- [ ] task 2\n- [ ] task 3\n- [ ] task 4\n- [ ] task 5\n- [x] task 1')
    time.sleep(1.2)
    ui = snapshot()
    assert [node.get('content-desc') for node in tasks_in(ui)] == [f'task {i}' for i in range(2, 6)], texts(ui)
    assert '+1 checked item' in texts(ui), texts(ui)
    restore('compact-5.md')
    print('Android isolated R8 UI (move checked on): tick moves after the stroke, card stays, untick, two quick taps, checklist card PASS')
    raise SystemExit()


def no_button(ui):
    """A card has no button (plan lagere kaarten, R1): a tap on the card opens the note."""
    assert not any(t.startswith('Open note') for t in texts(ui)), texts(ui)
    assert not any(node.get('class') == 'android.widget.Button' and node.get('text') for node in ui.iter('node')), texts(ui)


def rotate(quarter):
    run('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0')
    run('shell', 'settings', 'put', 'system', 'user_rotation', str(quarter))
    time.sleep(2)


def focus():
    return run('shell', 'dumpsys', 'window').decode(errors='replace').split('mCurrentFocus=', 1)[1].split('\n', 1)[0]


def card_texts(ui):
    """The texts on the board under the search field, without the app's own chrome."""
    field = next(node for node in ui.iter('node') if node.get('class') == 'android.widget.EditText')
    below = bounds(field)[3]
    return [node.get('text') for node in ui.iter('node') if node.get('text') and bounds(node)[1] >= below]


# Like Keep: up to 10 open tasks right away, no More/Less, the rest counted in one small line.
ui = search('compact-100')
tasks = tasks_in(ui)
assert len(tasks) == 10, len(tasks)
assert 'More' not in texts(ui) and 'Less' not in texts(ui)
assert '+90 more' in texts(ui), texts(ui)
no_button(ui)
last = tasks[-1]
index = int(last.get('content-desc').split()[1])
tap(last)
saved = wait_saved(index + 1, f'- [x] task {index}')
assert len([line for line in saved.splitlines() if line.startswith('- [')]) == 100
assert sum('[x]' in line for line in saved.splitlines()) == 1
time.sleep(1.2)  # the pen strikes it through, then it joins the checked ones
ui = snapshot()
names = [node.get('content-desc') for node in tasks_in(ui)]
assert f'task {index}' not in names and len(names) == 10, names
# Open and ticked tasks left out: one line (keuze 2 = A).
assert '+90 more (1 checked)' in texts(ui), texts(ui)
no_button(ui)
restore('compact-100.md')

ui = search('compact-checked')
assert [node.get('content-desc') for node in tasks_in(ui, r'chk \d+')] == [f'chk {i}' for i in range(1, 16, 2)], tasks_in(ui, r'chk \d+')
assert '+7 checked items' in texts(ui), texts(ui)

ui = search('compact-mixed')
# Tasks with other text make a mixed card (design kaarten-en-lijsten, part 5): the rows in the note's order, every
# task with a real box, the ticked one struck through in place, no "+N checked items".
mixed = tasks_in(ui, r'M[AB]')
assert [node.get('content-desc') for node in mixed] == ['MA', 'MB'], texts(ui)
assert checked(ui, mixed) == ['false', 'true'], [node.attrib for node in mixed]
tops = [bounds(text_with(ui, 'Intro line'))[1], *(bounds(node)[1] for node in mixed), bounds(text_with(ui, 'Outro'))[1]]
assert tops == sorted(tops), tops
assert not any('checked item' in t for t in texts(ui)), texts(ui)
# Ticked and unticked again; with the setting off (its default) the task stays on its line.
tap(mixed[0])
wait_saved(3, '- [x] MA', 'compact-mixed.md')
time.sleep(1)
ui = snapshot()
assert checked(ui, tasks_in(ui, r'M[AB]')) == ['true', 'true'], texts(ui)
tap(tasks_in(ui, 'MA')[0])
wait_saved(3, '- [ ] MA', 'compact-mixed.md')
restore('compact-mixed.md')

ui = search('compact-ggggh')
assert [node.get('content-desc') for node in tasks_in(ui, r'G[AB]')] == ['GA', 'GB'], texts(ui)
assert any(t.startswith('• Apples') for t in texts(ui)) and any(t.startswith('1. First') for t in texts(ui)), texts(ui)

# Lists in levels: each level a margin, 3 levels on the card, deeper stays on the third.
ui = search('compact-levels')
left = {word: bounds(text_with(ui, f'• {word}'))[0] for word in ['One', 'Two', 'Three', 'Four']}
assert left['One'] < left['Two'] < left['Three'] == left['Four'], left
assert bounds(text_with(ui, 'After'))[0] == left['One'], left

# A ticked task with an open sub-task stays, struck through, as its heading; the other ticked one folds.
ui = search('compact-head')
head = tasks_in(ui, r'Suitcase|Charger|Passport|Bag')
assert [node.get('content-desc') for node in head] == ['Suitcase', 'Charger', 'Bag'], texts(ui)
assert checked(ui, head)[0] == 'true' and '+1 checked item' in texts(ui), texts(ui)

ui = search('compact-tagged')
assert [node.get('content-desc') for node in tasks_in(ui, r'milk|bread')] == ['milk', 'bread'], texts(ui)

# mrjo118's note (Joplin forum 51337): a lot of text, then 3 tasks. The text fills the text card's room and ends in "…"
# (drawn by the text itself, so only on the screenshot); the tasks behind it are not counted (joplin #70, PR #88).
ui = search('compact-article')
assert not tasks_in(ui, r'[ABC]'), tasks_in(ui, r'[ABC]')
assert not any(t.startswith('+') for t in card_texts(ui)) and '…' not in texts(ui), texts(ui)
no_button(ui)
shots = Path(tempfile.gettempdir()) / 'kilo/compact-card-checks'
shots.mkdir(parents=True, exist_ok=True)
(shots / 'android-article.png').write_bytes(run('exec-out', 'screencap', '-p'))

# A mixed card with 10 tasks shown: the open and the ticked ones under the cut both count.
ui = search('compact-mixhide')
assert len(tasks_in(ui, r'mh \d+')) == 10, texts(ui)
assert '+3 more (2 checked)' in texts(ui), texts(ui)
no_button(ui)

# The end of a mixed card: a last line of text gets "…" and no count, also with an empty row or a table after it.
for name, pattern, count, last in [('endtext', r'et \d+', 10, 'Last text line…'), ('endgap', r'eg \d+', 10, 'Words before the gap…'),
                                   ('endlater', r'el \d+', 2, r'Line \d…')]:
    ui = search(f'compact-{name}')
    assert len(tasks_in(ui, pattern)) == count, (name, texts(ui))
    dotted = [t for t in card_texts(ui) if t.endswith('…')]
    assert len(dotted) == 1 and re.fullmatch(last, dotted[0]), (name, texts(ui))
    assert not any(re.match(r'\+\d', t) for t in card_texts(ui)), (name, texts(ui))
    no_button(ui)
    (shots / f'android-{name}.png').write_bytes(run('exec-out', 'screencap', '-p'))
# A table as the last row: the count stays under it.
ui = search('compact-endtable')
assert len(tasks_in(ui, r'eb \d+')) == 10 and any('k1' in t for t in texts(ui)), texts(ui)
assert '+2 more (1 checked)' in texts(ui) and not any(t.endswith('…') for t in card_texts(ui)), texts(ui)
no_button(ui)

# Many short lines: the last one on the card ends in "…", no line of its own.
ui = search('compact-short')
shown = [t for t in card_texts(ui) if t.startswith('Short ')]
assert shown and re.fullmatch(r'Short \d+…', shown[-1]) and all(not t.endswith('…') for t in shown[:-1]), shown
assert '…' not in texts(ui), texts(ui)
no_button(ui)

# A table further on that does not fit: the text stays as it is, a line with only "…" says there is more.
ui = search('compact-tablelate')
shown = [t for t in card_texts(ui) if t.startswith('Before ')]
assert shown[-1] == 'Before 8' and '…' in texts(ui), texts(ui)
assert not any('k1' in t for t in texts(ui)), texts(ui)
no_button(ui)

# One long paragraph: the card shows that the note goes on.
ui = search('compact-long')
long = [t for t in card_texts(ui) if t.startswith('Long sentence 1 ')]
assert long and long[0].rstrip().endswith('…'), long
no_button(ui)

# #54: a table first, text under it. The card shows the same rows standing and lying (R2), the table always (R3).
ui = search('compact-table54')
standing = card_texts(ui)
assert any('Feature' in t for t in standing) and any('Text under the table' in t for t in standing), standing
no_button(ui)
(shots / 'android-table54-standing.png').write_bytes(run('exec-out', 'screencap', '-p'))
try:
    rotate(1)
    ui = search('compact-table54')  # turning the screen starts the board again
    lying = card_texts(ui)
    (shots / 'android-table54-lying.png').write_bytes(run('exec-out', 'screencap', '-p'))
    no_button(ui)
finally:
    rotate(0)
assert lying == standing, (standing, lying)

# The same card in the left and in the right column: as high in both (#176), the count line at the same height.
ui = search('compact-twin')
lines = [node for node in ui.iter('node') if node.get('text') == '+3 checked items']
assert len(lines) == 2 and bounds(lines[0])[0] != bounds(lines[1])[0], [bounds(node) for node in lines]
assert bounds(lines[0])[1] == bounds(lines[1])[1] and bounds(lines[0])[3] == bounds(lines[1])[3], [bounds(node) for node in lines]
no_button(ui)
# A tap on the count line is a tap on the card: it opens the note.
tap(lines[0])
time.sleep(1.5)
assert 'EditorActivity' in focus(), focus()
for _ in range(3):
    if 'NotesListActivity' in focus():
        break
    run('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    time.sleep(1)
assert 'NotesListActivity' in focus(), focus()
print('Android isolated R8 UI: 10 open tasks, real source tick then counted, checked folded, mixed card ticks both ways, '
      'ggggh, levels, heading task, tag line, article, mixed count, the end of a mixed card, short lines, later table, long text, #54 standing '
      'and lying, twins as high, count line opens PASS')
