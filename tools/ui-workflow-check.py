"""Independent keys, persisted drag priority, minutes and anchored white popover."""
import tempfile
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1]
output = Path(os.environ.get('DSH_UI_SCREENSHOTS', str(Path(tempfile.gettempdir()) / 'dsh-mk-ui-test')))
output.mkdir(parents=True, exist_ok=True)
output.mkdir(parents=True, exist_ok=True)
checks = 0
def passed(name):
    global checks
    checks += 1
    print('  ok  ' + name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1180, 'height': 960})
    page.add_init_script('window.EventSource = undefined')
    page.on('dialog', lambda dialog: dialog.accept())
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.request.get(base + '/fixture/reset')
    page.goto(base + '/?surface=row')
    page.wait_for_load_state('networkidle')
    pool = page.locator('[data-pool="main"]')
    a = pool.locator('[data-keyref="KEY_A"]')
    b = pool.locator('[data-keyref="KEY_B"]')
    for key in [a, b]:
        expect(key.locator('.dsh-mk-key-name')).to_be_visible()
        expect(key.locator('[data-field="name"]')).to_have_count(0)
        expect(key.locator('[data-field="key"]')).to_be_visible()
        expect(key.locator('[data-action="test"]')).to_be_visible()
    assert page.locator('textarea').count() == 0
    passed('each named key has inline name, independent value/test and no permanent name input')
    b.locator('[data-action="toggle"]').click()
    expect(b).to_have_attribute('data-paused', 'false')
    a.locator('[data-action="test"]').click()
    expect(a.locator('.dsh-mk-test-result')).to_contain_text('测试通过')
    assert page.request.get(base + '/fixture/inspect').json()['probes'] == ['KEY_A']
    expect(b.locator('.dsh-mk-test-result')).to_contain_text('未测试')
    passed('single-key test invokes only the selected fake credential and shows local result')
    a.locator('.dsh-mk-key-name').dblclick()
    a.locator('[data-field="name"]').fill('未保存的名称')
    def drag(source, target):
        source.locator('[data-action="drag"]').scroll_into_view_if_needed()
        handle = source.locator('[data-action="drag"]').bounding_box()
        box = target.bounding_box()
        page.mouse.move(handle['x'] + handle['width'] / 2, handle['y'] + handle['height'] / 2)
        page.mouse.down()
        page.mouse.move(box['x'] + 12, box['y'] + box['height'] / 2, steps=12)
        page.mouse.up()
    drag(b, a)
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_B')
    expect(a.locator('[data-field="name"]')).to_have_value('未保存的名称')
    data = page.request.get(base + '/fixture/inspect').json()
    assert [row['ref'] for row in data['raw']['pools']['main']['entries']] == ['KEY_B', 'KEY_A']
    assert [row['priority'] for row in data['raw']['pools']['main']['entries']] == [10, 20]
    assert data['nextRef'] == 'KEY_B'
    passed('real drag persists array/priority and changes actual selectKey choice without losing draft')
    # A click is not a reorder, and Escape cancels a preview without writing.
    before = data['revision']
    b.locator('[data-action="drag"]').click()
    assert page.request.get(base + '/fixture/inspect').json()['revision'] == before
    start = b.locator('[data-action="drag"]').bounding_box()
    target = a.bounding_box()
    page.mouse.move(start['x'] + 12, start['y'] + 12)
    page.mouse.down()
    page.mouse.move(target['x'] + 12, target['y'] + target['height'] / 2, steps=10)
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_A')
    page.keyboard.press('Escape')
    page.mouse.up()
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_B')
    assert page.request.get(base + '/fixture/inspect').json()['revision'] == before
    passed('drag previews before release; click and Escape cannot persist a reorder')
    a.locator('[data-action="save"]').click()
    expect(a.locator('.dsh-mk-key-name')).to_contain_text('未保存的名称')
    assert page.request.get(base + '/fixture/inspect').json()['raw']['pools']['main']['entries'][1]['priority'] == 20
    passed('saving a draft after reorder cannot restore obsolete priority')
    a.locator('[data-action="up"]').click()
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_A')
    a.locator('[data-action="drag"]').focus()
    page.keyboard.press('ArrowDown')
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_B')
    passed('buttons and keyboard both reorder keys')
    page.reload()
    page.wait_for_load_state('networkidle')
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_B')
    passed('key order survives page reload')
    a.locator('.dsh-mk-key-name').dblclick()
    expect(a.locator('[data-field="name"]')).to_be_focused()
    a.locator('[data-field="name"]').fill('取消的名称')
    page.keyboard.press('Escape')
    expect(a.locator('.dsh-mk-key-name')).to_have_text('未保存的名称')
    a.locator('.dsh-mk-key-name').focus()
    page.keyboard.press('F2')
    a.locator('[data-field="name"]').fill('回车保存名称')
    page.keyboard.press('Enter')
    expect(a.locator('.dsh-mk-key-name')).to_have_text('回车保存名称')
    passed('inline rename focuses/selects, Escape cancels and F2/Enter saves')
    page.request.get(base + '/fixture/conflict')
    a.locator('[data-action="up"]').click()
    expect(page.get_by_role('alert')).to_contain_text('配置已被其他窗口修改')
    assert page.request.get(base + '/fixture/inspect').json()['raw']['pools']['main']['entries'][0]['ref'] == 'KEY_B'
    page.get_by_role('button', name='刷新', exact=True).click()
    # The next successful mutation clears the conflict notice.
    passed('revision conflict cannot overwrite a concurrently changed order')
    page.locator('[data-tab="settings"]').click()
    policy = page.locator('[data-section="policy"]')
    expect(policy.locator('[data-field="cooldownMs"]')).to_have_value('1')
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_have_value('30')
    policy.locator('[data-field="cooldownMs"]').fill('5')
    policy.locator('[data-field="cooldownMaxMs"]').fill('10')
    policy.locator('[data-retry-field="quotaDailyAt"] [data-minutes="300"]').click()
    policy.locator('[data-action="savePolicy"]').click()
    data = page.request.get(base + '/fixture/inspect').json()['raw']['retry']
    assert data['cooldownMs'] == 300000 and data['cooldownMaxMs'] == 600000 and data['quotaCooldownMs'] == 18000000
    page.reload()
    page.wait_for_load_state('networkidle')
    page.locator('[data-tab="settings"]').click()
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_have_value('300')
    passed('5/10/300 minutes persist losslessly as milliseconds and reload correctly')
    policy.locator('[data-field="cooldownMs"]').fill('-1')
    expect(policy.locator('[data-action="savePolicy"]')).to_be_disabled()
    policy.locator('[data-field="cooldownMs"]').fill('5')
    passed('invalid negative cooldown cannot be saved')
    policy.locator('[data-field="modelBound"]').check()
    policy.locator('[data-action="savePolicy"]').click()
    expect(policy.locator('[data-action="savePolicy"]')).to_be_enabled()
    assert page.request.get(base + '/fixture/inspect').json()['raw']['retry']['modelBound'] is True
    passed('model-bound health can be enabled in the global rotation policy')
    page.screenshot(path=str(output / 'settings-minutes.png'), full_page=True)
    for scheme in ['light', 'dark']:
        page.emulate_media(color_scheme=scheme)
        page.locator('[data-tab="keys"]').click()
        # Mimic an inset session header, NOT the app window's top-right corner.
        page.locator('#chip').evaluate("node => node.style.cssText = 'position:fixed;top:130px;right:240px;transform:translateZ(0);overflow:hidden;z-index:2'")
        page.locator('.dsh-mk-chip').click()
        popup = page.locator('.dsh-mk-pop')
        expect(popup).to_be_visible()
        expect(popup.locator('.dsh-mk-pop-key')).to_have_count(2)
        page.wait_for_function("Math.abs(document.querySelector('.dsh-mk-pop').getBoundingClientRect().top - document.querySelector('.dsh-mk-chip').getBoundingClientRect().bottom - 8) < 2")
        bounds = popup.bounding_box()
        anchor = page.locator('.dsh-mk-chip').bounding_box()
        assert abs(bounds['x'] + bounds['width'] - anchor['x'] - anchor['width']) < 2
        expected_background = page.evaluate('''() => { const probe = document.createElement('span');
            probe.style.color = 'var(--dsw-alias-bg-layer-1)'; document.body.append(probe);
            const value = getComputedStyle(probe).color; probe.remove(); return value; }''')
        expected_text = page.evaluate('''() => { const probe = document.createElement('span');
            probe.style.color = 'var(--dsw-alias-label-primary)'; document.body.append(probe);
            const value = getComputedStyle(probe).color; probe.remove(); return value; }''')
        assert popup.evaluate('node => getComputedStyle(node).backgroundColor') == expected_background
        assert popup.evaluate('node => getComputedStyle(node).color') == expected_text
        assert page.locator('.dsh-mk-pop-layer').evaluate('node => node.matches(":popover-open")')
        page.screenshot(path=str(output / f'status-anchored-{scheme}.png'))
        page.locator('#chip').evaluate("node => node.style.top = '180px'")
        page.set_viewport_size({'width': 1160, 'height': 940})
        page.wait_for_function("Math.abs(document.querySelector('.dsh-mk-pop').getBoundingClientRect().top - document.querySelector('.dsh-mk-chip').getBoundingClientRect().bottom - 8) < 2")
        page.locator('.fixture-host-detailMain h1').click()
        expect(popup).to_have_count(0)
        passed(f'{scheme} popup follows theme tokens, anchors under inset/transformed header, follows resize and closes outside')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.locator('#chip').evaluate("node => node.style.cssText = 'position:fixed;top:80px;right:24px;z-index:2'")
    page.locator('.dsh-mk-chip').click()
    popup = page.locator('.dsh-mk-pop')
    expect(popup).to_be_visible()
    bounds = popup.bounding_box()
    assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= 390
    page.screenshot(path=str(output / 'status-anchored-mobile.png'))
    page.keyboard.press('Escape')
    expect(popup).to_have_count(0)
    passed('mobile popup remains inside viewport and Escape closes it')
    # Real touch input uses the same captured pointer path as the mouse above.
    page.locator('#chip').evaluate("node => node.style.cssText = ''")
    page.set_viewport_size({'width': 800, 'height': 1000})
    pool.scroll_into_view_if_needed()
    handle = a.locator('[data-action="drag"]')
    bounds = b.bounding_box()
    source_box = handle.bounding_box()
    touch = page.context.new_cdp_session(page)
    touch.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': source_box['x'] + 12, 'y': source_box['y'] + 12}]})
    touch.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': bounds['x'] + 12, 'y': bounds['y'] + 25}]})
    touch.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_A')
    passed('touch pointer reorder moves keys without relying on HTML drag events')
    page.set_viewport_size({'width': 1180, 'height': 960})
    a.scroll_into_view_if_needed()
    # Compact desktop rows must match the requested physical alignment.
    name_box = a.locator('.dsh-mk-key-name').bounding_box()
    meta = a.locator('.dsh-mk-key-meta').bounding_box()
    secret = a.locator('[data-field="key"]').bounding_box()
    actions = a.locator('.dsh-mk-key-form-actions').bounding_box()
    manual = a.locator('.dsh-mk-manual summary').bounding_box()
    result = a.locator('.dsh-mk-test-result').bounding_box()
    remove = a.locator('[data-action="remove"]').bounding_box()
    assert meta['x'] > name_box['x'] and abs(meta['y'] - name_box['y']) < 15
    assert actions['x'] > secret['x'] and abs(actions['y'] - secret['y']) < 8
    status = a.locator('.dsh-mk-key-status').bounding_box()
    assert abs(result['y'] - status['y']) < 8 and result['x'] > status['x'], (result, status)
    assert remove['x'] < manual['x'] and abs(remove['y'] - manual['y']) < 4
    assert remove['y'] < secret['y'], 'primary actions belong beside the key name, not under its metadata'
    assert a.bounding_box()['height'] < 170, a.bounding_box()
    a.locator('.dsh-mk-manual summary').click()
    expect(a.locator('[data-action="markUnreachable"]')).to_be_visible()
    a.locator('.dsh-mk-manual summary').click()
    page.screenshot(path=str(output / 'compact-keys-desktop.png'), full_page=True)
    passed('compact rows align name/facts, API field/actions, manual/result/delete; manual controls expand')
    pool.locator('[data-section="addKey"] summary').click()
    pool.locator('[data-field="newName"]').fill('第三个账号')
    pool.locator('[data-field="newKey"]').fill('fixture-third-for-drag')
    pool.locator('[data-section="addKey"]').get_by_role('button', name='保存', exact=True).click()
    expect(pool.locator('.dsh-mk-key')).to_have_count(3)
    third = pool.locator('.dsh-mk-key').nth(2)
    ref = third.get_attribute('data-keyref')
    third = pool.locator(f'[data-keyref="{ref}"]')
    drag(third, a)
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', ref)
    drag(third, b)
    expect(pool.locator('.dsh-mk-key').last).to_have_attribute('data-keyref', ref)
    data = page.request.get(base + '/fixture/inspect').json()
    assert [row['ref'] for row in data['raw']['pools']['main']['entries']] == ['KEY_A', 'KEY_B', ref]
    assert [row['priority'] for row in data['raw']['pools']['main']['entries']] == [10, 20, 30]
    passed('three-key pointer drag moves last-to-first and first-to-last and persists all priorities')
    add = page.locator('[data-section="addPool"]')
    page.locator('[data-action="newPool"]').click()
    add.get_by_role('combobox').select_option('beta')
    add.locator('[data-field="poolName"]').fill('逐条输入')
    add.locator('[data-field="draftName"]').fill('第一个')
    add.locator('[data-field="draftKey"]').fill('fixture-independent-one')
    add.get_by_role('button', name='添加一把密钥', exact=False).click()
    add.locator('[data-field="draftName"]').nth(1).fill('第二个')
    add.locator('[data-field="draftKey"]').nth(1).fill('fixture-independent-two')
    add.get_by_role('button', name='保存', exact=True).click()
    expect(page.locator('[data-pool="逐条输入"] .dsh-mk-key')).to_have_count(2)
    data = page.request.get(base + '/fixture/inspect').json()
    assert [row['name'] for row in data['raw']['pools']['逐条输入']['entries']] == ['第一个', '第二个']
    expect(add.locator('[data-field="draftKey"]')).to_have_value('')
    passed('new pool accepts multiple independent key/name inputs and clears plaintext after save')
    assert not errors, errors
    browser.close()
print(f'{checks}/{checks} workflow checks passed')
