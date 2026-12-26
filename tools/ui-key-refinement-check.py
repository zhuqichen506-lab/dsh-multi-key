"""Six requested refinements in guarded host-shaped React; never real keys."""
import os
import tempfile
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1]
out = Path(os.environ.get('DSH_UI_SCREENSHOTS', str(Path(tempfile.gettempdir()) / 'dsh-mk-ui-test')))
out.mkdir(parents=True, exist_ok=True)
checks = 0
def passed(name):
    global checks
    checks += 1
    print('  ok  ' + name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width':1180,'height':1000})
    page.add_init_script('window.EventSource = undefined')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.request.get(base + '/fixture/reset')
    page.request.get(base + '/fixture/used')
    page.goto(base + '/?surface=row&settingsSidebar=1')
    page.wait_for_load_state('networkidle')
    pool = page.locator('[data-pool="main"]')
    a, b = pool.locator('[data-keyref="KEY_A"]'), pool.locator('[data-keyref="KEY_B"]')
    wide = a.bounding_box()['width']
    page.locator('.dsh-mk-chip').click()
    page.locator('.dsh-mk-pop').get_by_role('button', name='打开设置', exact=True).click()
    assert page.evaluate('settingsOpened') == 'dsh-multi-key'
    assert a.bounding_box()['width'] < wide
    passed('status settings action enters a real column-flex 420px narrow surface')
    for width in [420,360,300,260]:
        page.locator('.fixture-host-detail').evaluate('(e,w)=>e.style.width=w+"px"', width)
        field = a.locator('[data-field="key"]').bounding_box()
        label = a.locator('.dsh-mk-secret-field > span').bounding_box()
        eye = a.locator('[data-action="reveal"]').bounding_box()
        up, down = a.locator('[data-action="up"]').bounding_box(), a.locator('[data-action="down"]').bounding_box()
        assert label['x'] < field['x'] < eye['x']
        assert max(r['y'] for r in [field, eye]) - min(r['y'] for r in [field, eye]) < 5
        assert up['x'] < down['x'] and abs(up['y'] - down['y']) < 5
        assert field['width'] >= 32, (width,field)
        assert a.evaluate('e=>e.scrollWidth <= e.clientWidth')
    passed('260–420px keeps the credential row inline and the order controls together')
    expect(a.locator('[data-field="key"]')).to_have_attribute('placeholder', '留空则保留已存储的值：****111111')
    expect(a.locator('[data-field="key"]')).to_have_value('')
    expect(a.locator('.dsh-mk-key-head')).not_to_contain_text('111111')
    expect(a.locator('.dsh-mk-key-head')).not_to_contain_text('优先级')
    more, priority = a.locator('.dsh-mk-manual summary').bounding_box(), a.locator('.dsh-mk-key-priority').bounding_box()
    # The priority chip sits left of the row's menu button whenever the row is
    # one line; at rail widths the actions wrap beneath it.
    if abs(priority['y'] - more['y']) < 10:
        assert priority['x'] < more['x'], (priority, more)
    expect(a.locator('[data-action="reveal"] svg')).to_have_count(1)
    expect(a.locator('[data-action="reveal"]')).to_have_attribute('aria-label','完全展示')
    expect(a.locator('[data-action="reveal"]')).to_be_disabled()
    passed('suffix lives in blank input hint, priority follows manual control, eye stays gated')
    page.locator('.fixture-host-detail').evaluate('e=>e.style.width="420px"')
    a.screenshot(path=str(out / 'refined-narrow-credential.png'))
    page.locator('[data-tab="settings"]').click()
    security = page.locator('[data-section="security"]')
    security.get_by_role('checkbox').check()
    security.get_by_role('button',name='保存',exact=True).click()
    expect(security.get_by_role('button',name='保存',exact=True)).to_be_enabled()
    page.locator('[data-tab="keys"]').click()
    a.locator('[data-action="reveal"]').click()
    expect(a.locator('.dsh-mk-reveal')).to_have_text('fixture-only-not-real-111111')
    expect(a.locator('[data-action="reveal"]')).to_have_attribute('aria-label','隐藏')
    expect(a.locator('[data-action="reveal"]')).to_have_attribute('aria-pressed','true')
    a.locator('[data-action="reveal"]').click()
    expect(a.locator('.dsh-mk-reveal')).to_have_count(0)
    expect(a.locator('[data-action="reveal"]')).to_have_attribute('aria-pressed','false')
    passed('eye reveals and hides fake credential without weakening confirmation/security')

    page.locator('[data-tab="settings"]').click()
    policy = page.locator('[data-section="policy"]')
    policy.locator('[data-field="quotaDailyAtMode"]').select_option('time')
    policy.locator('[data-field="quotaDailyAt"]').fill('08:00')
    policy.locator('[data-field="cooldownDailyAtMode"]').select_option('time')
    policy.locator('[data-field="cooldownDailyAt"]').fill('00:00')
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_have_count(0)
    policy.locator('[data-action="savePolicy"]').click()
    expect(policy.locator('[data-action="savePolicy"]')).to_be_enabled()
    raw = page.request.get(base + '/fixture/inspect').json()['raw']['retry']
    policy.screenshot(path=str(out / 'refined-daily-cooldown.png'))
    assert raw['quotaDailyAt'] == '08:00' and raw['cooldownDailyAt'] == '00:00'
    assert raw['quotaCooldownMs'] == 1800000
    page.reload(); page.wait_for_load_state('networkidle')
    page.locator('[data-tab="settings"]').click()
    expect(policy.locator('[data-field="quotaDailyAt"]')).to_have_value('08:00')
    expect(policy.locator('[data-field="cooldownDailyAt"]')).to_have_value('00:00')
    passed('daily 00/08 selections persist; duration values remain intact after reload')
    page.locator('[data-tab="keys"]').click()
    a.locator('.dsh-mk-manual summary').click()
    a.locator('[data-action="markExhausted"]').click()
    expect(a.locator('.dsh-mk-key-status')).to_have_text('额度耗尽')
    state = page.request.get(base + '/dsh-multi-key/state').json()['pools'][0]['keys'][0]
    deadline = state['manualUntil']
    assert page.evaluate('(ms)=>new Date(ms).getHours()',deadline) == 8
    assert deadline > page.evaluate('Date.now()')
    expect(a.locator('.dsh-mk-key-head')).not_to_contain_text('正在使用')
    a.locator('[data-action="clear"]').click()
    expect(a.locator('.dsh-mk-key-status')).to_have_text('正在使用')
    expect(a.locator('.dsh-mk-key-head .dsh-mk-badge')).to_have_count(0)
    passed('manual daily deadline reaches next 08:00; one status position, health outranks last-used')
    a.locator('.dsh-mk-manual summary').click()
    policy = page.locator('[data-section="policy"]')
    page.locator('[data-tab="settings"]').click()
    policy.locator('[data-field="quotaDailyAtMode"]').select_option('duration')
    policy.locator('[data-action="savePolicy"]').click()
    expect(policy.locator('[data-action="savePolicy"]')).to_be_enabled()
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_be_enabled()
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_have_value('30')
    passed('switching back to duration restores the previous 30-minute value')
    page.locator('[data-tab="keys"]').click()
    page.locator('.fixture-host-detail').evaluate('e=>e.style.width="960px"')
    b.locator('[data-action="toggle"]').click()
    expect(b.locator('.dsh-mk-key-status')).to_have_text('可用')
    page.screenshot(path=str(out / 'refined-key-rows.png'),full_page=True)

    # Record WAAPI displacement plus verify actual pointer/card geometry, not
    # only whether an animate() call happened.
    page.evaluate('''() => {window.motionCalls=[]; const original=Element.prototype.animate;
      Element.prototype.animate=function(frames,options){window.motionCalls.push({ref:this.dataset.keyref,frames,options});return original.call(this,frames,options)};}''')
    a.locator('[data-field="key"]').fill('fake-unsaved-draft')
    handle = a.locator('[data-action="drag"]'); handle.scroll_into_view_if_needed()
    hb = handle.bounding_box()
    start = a.bounding_box()
    y = hb['y'] + hb['height']/2
    page.mouse.move(hb['x']+12,y); page.mouse.down()
    expect(a).to_have_attribute('data-grabbed','true')
    assert a.locator('.dsh-mk-key-surface').evaluate('e=>getComputedStyle(e).boxShadow') != 'none'
    page.mouse.move(hb['x']+12,y+30,steps=4)
    expect(a).to_have_attribute('data-dragging','true')
    moved = a.bounding_box()
    assert abs(moved['y']-start['y']-30) < 3, (start,moved)
    target = b.bounding_box()
    target_y = target['y']+target['height']/2
    page.mouse.move(hb['x']+12,target_y,steps=10)
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref','KEY_B')
    assert abs(a.bounding_box()['y']-start['y']-(target_y-y)) < 3
    assert page.evaluate('motionCalls.some(c=>c.ref === "KEY_B" && c.options.duration===240)')
    page.screenshot(path=str(out / 'refined-drag-follow.png'))
    page.mouse.up()
    expect(a).to_have_attribute('data-dragging','false')
    expect(a).to_have_attribute('data-grabbed','false')
    expect(a.locator('[data-field="key"]')).to_have_value('fake-unsaved-draft')
    assert page.request.get(base + '/fixture/inspect').json()['raw']['pools']['main']['entries'][0]['ref'] == 'KEY_B'
    assert page.evaluate('motionCalls.some(c=>c.ref === "KEY_A" && c.options.duration===200)')
    passed('handle lifts, card tracks pointer, neighbors FLIP, release settles and draft survives')
    # Cancel after movement: no settings revision or secret write.
    before = page.request.get(base + '/fixture/inspect').json()['revision']
    hb = b.locator('[data-action="drag"]').bounding_box()
    ab = a.bounding_box()
    page.mouse.move(hb['x']+12,hb['y']+12); page.mouse.down()
    page.mouse.move(hb['x']+12,ab['y']+ab['height']/2,steps=6)
    page.keyboard.press('Escape'); page.mouse.up()
    expect(b).to_have_attribute('data-grabbed','false')
    assert page.request.get(base + '/fixture/inspect').json()['revision'] == before
    passed('Escape cancels lifted preview without writing settings or secret draft')

    # A whole-pool run must displace an older single-test failure on the same
    # row: the row used to keep showing the failure because the panel's own
    # single-test cache outranked the newer persisted result.
    page.reload(); page.wait_for_load_state('networkidle'); page.wait_for_timeout(500)
    a = pool.locator('[data-keyref="KEY_A"]')
    page.request.get(base + '/fixture/failProbe?ref=KEY_A')
    a.locator('[data-action="test"]').click()
    expect(a.locator('.dsh-mk-test-result')).to_contain_text('未能确认', timeout=15000)
    expect(a.locator('.dsh-mk-probe-message')).to_contain_text('timed out')
    passed('a failing single test reports on its own row')
    page.request.get(base + '/fixture/failProbe')
    page.get_by_role('button', name='测试全部密钥', exact=True).click()
    expect(page.locator('.dsh-mk-report-row')).to_have_count(2, timeout=25000)
    expect(a.locator('.dsh-mk-test-result')).to_contain_text('测试通过', timeout=15000)
    expect(a.locator('.dsh-mk-probe-message')).to_have_count(0)
    passed('a later pool run clears the stale single-test failure from the row')
    assert not errors,errors
    passed('no browser runtime errors')
    browser.close()
print(f'{checks}/{checks} checks passed')
