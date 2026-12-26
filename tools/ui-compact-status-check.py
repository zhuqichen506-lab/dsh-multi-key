"""Compact status at real Chromium sizes, using only the isolated fake fixture."""
import os
import tempfile
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1]
output = Path(os.environ.get('DSH_UI_SCREENSHOTS', str(Path(tempfile.gettempdir()) / 'dsh-mk-ui-test')))
output.mkdir(parents=True, exist_ok=True)
checks = 0
errors = []
def passed(name):
    global checks
    checks += 1
    print('  ok  ' + name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1180, 'height': 900})
    page.add_init_script('window.EventSource = undefined')
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.request.get(base + '/fixture/reset')
    # Four independent-looking fake entries match the user's everyday density.
    for suffix in ['C', 'D']:
        assert page.request.post(base + '/dsh-multi-key/keys', data={
            'ref': 'KEY_' + suffix, 'value': 'fixture-only-not-real-' + suffix * 6}).ok
    state = page.request.get(base + '/dsh-multi-key/state').json()
    entries = [{'ref': 'KEY_' + s, 'name': n, 'priority': i * 10, 'enabled': True}
               for i, (s, n) in enumerate(zip('ABCD', ['主账号', '备用账号', '第三账号', '第四账号']), 1)]
    assert page.request.put(base + '/dsh-multi-key/config', data={
        'revision': state['revision'], 'ops': [{'op': 'set', 'path': ['pools', 'main', 'entries'], 'value': entries}]}).ok
    page.goto(base + '/?surface=row')
    page.wait_for_load_state('networkidle')
    chip = page.locator('.dsh-mk-chip')
    chip.click()
    popup = page.locator('.dsh-mk-pop')
    expect(popup.locator('[data-status-ref]')).to_have_count(4)
    box = popup.bounding_box()
    assert box['width'] == 350 and box['height'] <= 350, box
    assert box['y'] >= chip.bounding_box()['y'] + chip.bounding_box()['height']
    expect(popup.locator('.dsh-mk-pop-hint')).to_have_count(0)
    expect(popup).not_to_contain_text('首次接管')
    expect(popup).not_to_contain_text('不代表已通过连接测试')
    expect(popup.locator('.dsh-mk-legend')).to_have_count(5)
    expect(popup.locator('.dsh-mk-pop-session')).to_contain_text('当前对话')
    expect(popup.locator('.dsh-mk-usage-head .dsh-mk-usage-col')).to_have_count(2)
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="selections"]')).to_have_text('1')
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="requests"]')).to_have_text('2')
    expect(popup.locator('[data-usage-ref="KEY_A"]')).to_have_attribute('aria-label', '1 次选用 · 2 次请求')
    # A common fixed padding makes active and inactive rows align identically.
    positions = popup.locator('.dsh-mk-pop-key').evaluate_all('es => es.map(e=>e.getBoundingClientRect().x)')
    assert max(positions) - min(positions) < 1, positions
    passed('four-key popup is 350px wide, under 350px tall; counts and rows align')
    page.screenshot(path=str(output / 'status-compact-four-keys.png'))
    popup.screenshot(path=str(output / 'status-compact-card.png'))
    metrics = {'fourKeys': box}

    for width, height, locale in [(360, 640, 'zh-CN'), (320, 568, 'zh-CN'), (360, 640, 'en')]:
        page.set_viewport_size({'width': width, 'height': height})
        if locale == 'en':
            page.goto(base + '/?surface=row&locale=en')
            page.wait_for_load_state('networkidle')
            chip.click()
        expect(popup.locator('[data-status-ref]')).to_have_count(4)
        page.wait_for_function('() => { const r=document.querySelector(".dsh-mk-pop").getBoundingClientRect(); return r.right <= innerWidth-11 && r.left >= 11; }')
        box = popup.bounding_box()
        assert box['x'] >= 11 and box['x'] + box['width'] <= width - 11, box
        assert popup.evaluate('e => e.scrollWidth <= e.clientWidth')
        for row in popup.locator('[data-status-ref]').all():
            assert row.evaluate('e => e.scrollWidth <= e.clientWidth')
            identity = row.locator('.dsh-mk-pop-key')
            name, tail = identity.locator('span').bounding_box(), identity.locator('small').bounding_box()
            assert tail['x'] > name['x'] and abs(tail['y'] - name['y']) < 5
        expect(popup.get_by_role('button', name='Open settings' if locale == 'en' else '打开设置', exact=True)).to_be_in_viewport()
        page.screenshot(path=str(output / f'status-compact-{width}-{locale}.png'))
        passed(f'{width}px {locale}: no horizontal overflow, inline suffix and visible actions')

    page.emulate_media(color_scheme='dark', reduced_motion='reduce')
    expected_background = page.evaluate('''() => { const probe = document.createElement('span');
        probe.style.color = 'var(--dsw-alias-bg-layer-1)'; document.body.append(probe);
        const value = getComputedStyle(probe).color; probe.remove(); return value; }''')
    assert popup.evaluate('e=>getComputedStyle(e).backgroundColor') == expected_background
    assert page.locator('.dsh-mk-pop-layer').evaluate("e=>getComputedStyle(e,'::backdrop').backdropFilter") == 'none'
    assert popup.locator('.dsh-mk-key-activity[data-current="true"]').evaluate("e=>getComputedStyle(e,'::after').animationName") == 'none'
    passed('themed status surface, transparent backdrop and static reduced-motion ring remain')

    popup.get_by_role('button', name='Open settings', exact=True).click()
    expect(popup).to_have_count(0)
    guide = page.locator('[data-section="statusGuide"]')
    expect(guide).to_be_visible()
    expect(guide).to_contain_text('first use')
    expect(guide).to_contain_text('Pale green background')
    assert page.evaluate('settingsOpened') == 'dsh-multi-key'
    assert page.request.get(base + '/fixture/inspect').json()['probes'] == []
    passed('full explanations live on the functional page; opening status never probes')

    # Stress long names, two pools, many keys and oversized counters without
    # adding any new fake secrets or invoking an adapter. The two pools sit on
    # different providers, which is what makes "the model's pool" meaningful.
    state = page.request.get(base + '/dsh-multi-key/state').json()
    keys = [{'ref': 'KEY_A' if i == 0 else f'FAKE_{i}',
             'name': '非常长的中文密钥名称 LongCredentialName' * 3, 'priority': i, 'enabled': True} for i in range(30)]
    assert page.request.put(base + '/dsh-multi-key/config', data={
        'revision': state['revision'], 'ops': [
            {'op': 'set', 'path': ['pools', 'main', 'entries'], 'value': keys},
            {'op': 'set', 'path': ['pools', 'second'], 'value': {'provider': 'beta', 'entries': entries}}]}).ok
    def large_counts(route):
        response = route.fetch()
        body = response.json()
        for pool in body['pools']:
            for key in pool['keys']:
                key['sessionUsage'] = {'selections': 123456, 'requests': 987654321}
        route.fulfill(response=response, body=json.dumps(body))
    page.route('**/dsh-multi-key/state?**', large_counts)
    page.goto(base + '/?surface=row')
    page.wait_for_load_state('networkidle')
    # This conversation has no selected key yet, so nothing but the pool names
    # is known about it.
    page.evaluate("changeSession('session-two')")
    chip.click()
    # The status surface answers for one conversation: it shows the pool of the
    # current model, never every pool on the machine. With two pools and no
    # model known yet, it lists pool names only.
    expect(popup.locator('[data-status-ref]')).to_have_count(0)
    expect(popup.locator('[data-action="focusPool"]')).to_have_count(2)
    expect(popup.locator('.dsh-mk-pop-focus')).to_be_visible()
    passed('two pools without a known model list names only, not every key')
    popup.locator('[data-action="focusPool"][data-pool="main"]').click()
    expect(popup.locator('[data-status-ref]')).to_have_count(30)
    scrolling = popup.locator('.dsh-mk-pop-pools')
    assert scrolling.evaluate('e=>e.scrollHeight > e.clientHeight')
    expect(popup.get_by_role('button', name='打开设置', exact=True)).to_be_in_viewport()
    expect(popup.get_by_role('button', name='再次测试', exact=True)).to_be_in_viewport()
    assert popup.evaluate('e=>e.scrollWidth <= e.clientWidth')
    scrolling.evaluate('e=>e.scrollTop=e.scrollHeight')
    passed('many keys scroll inside the list; long names and large counts do not hide actions')
    # The selected model decides the pool on its own, and it supersedes the
    # manual choice made above.
    page.evaluate("setModelSelection('beta', 'beta-model')")
    expect(popup.locator('[data-status-ref]')).to_have_count(4, timeout=8000)
    expect(popup.locator('.dsh-mk-pop-pool b')).to_have_text('second')
    expect(chip.locator('.dsh-mk-mono')).to_have_text('4/4', timeout=8000)
    passed('a selected model narrows status to its own pool and its own counts')
    page.evaluate('setModelSelection(null)')
    page.evaluate("changeSession('session-two')")
    expect(popup.locator('[data-action="focusPool"]')).to_have_count(2, timeout=8000)
    passed('without a model or a serving key the panel lists pool names again')
    page.keyboard.press('Escape')
    expect(popup).to_have_count(0)
    expect(chip).to_be_focused()
    chip.click()
    page.locator('header.fixture > span').click()
    expect(popup).to_have_count(0)
    passed('Escape and outside click still close status and return keyboard focus')
    assert not errors, errors
    passed('no browser runtime errors')
    print(json.dumps(metrics))
    browser.close()
print(f'{checks}/{checks} checks passed')
