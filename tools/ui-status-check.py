"""0.1.5 pool controls, FLIP, dialog navigation and conversation statistics."""
import os
import tempfile
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1]
output = Path(os.environ.get('DSH_UI_SCREENSHOTS', str(Path(tempfile.gettempdir()) / 'dsh-mk-ui-test')))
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
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.request.get(base + '/fixture/reset')
    page.goto(base + '/?surface=row')
    page.wait_for_load_state('networkidle')
    pool = page.locator('[data-pool="main"]')
    a = pool.locator('[data-keyref="KEY_A"]')
    enabled = pool.locator('[data-field="poolEnabled"]')
    expect(enabled).to_be_checked()
    enabled.click()
    expect(enabled).not_to_be_checked()
    expect(enabled).to_be_enabled()
    state = page.request.get(base + '/dsh-multi-key/state').json()
    assert state['pools'][0]['enabled'] is False and state['pools'][0]['enabledKeys'] == 1
    page.reload(); page.wait_for_load_state('networkidle')
    expect(enabled).not_to_be_checked()
    enabled.click(); expect(enabled).to_be_checked(); expect(enabled).to_be_enabled()
    assert page.request.get(base + '/fixture/inspect').json()['raw']['pools']['main']['enabled'] is True
    passed('pool off/on is boolean, actually persists and survives reload')
    head = pool.locator('.dsh-mk-card-head')
    assert head.locator('[data-field="poolEnabled"]').count() == 1
    assert head.locator('[data-action="testPool"]').count() == 1
    # A pool's own rotation policy lives on its settings page.
    page.locator('[data-pool-tab="main"]').click()
    page.locator('[data-tab="settings"]').click()
    page.locator('[data-section="poolPolicy"] [data-field="poolStrategy"]').select_option('round-robin')
    assert page.request.get(base + '/fixture/inspect').json()['raw']['pools']['main']['strategy'] == 'round-robin'
    page.locator('[data-tab="keys"]').click()
    pool.locator('[data-field="probeModel"]').select_option('alpha-model')
    assert page.request.get(base + '/fixture/inspect').json()['raw']['pools']['main']['probeModel'] == 'alpha-model'
    expect(enabled).to_be_enabled()
    passed('pool controls and the test-model picker stay on the key page and persist')
    test = a.locator('[data-action="test"]').bounding_box()
    pause = a.locator('[data-action="toggle"]').bounding_box()
    save = a.locator('[data-action="save"]').bounding_box()
    delete = a.locator('[data-action="remove"]').bounding_box()
    assert test['x'] < pause['x'] and abs(test['y'] - pause['y']) < 5
    assert save['x'] < delete['x'] and abs(save['y'] - delete['y']) < 5
    passed('test sits left of pause; save sits left of delete')
    for width in [1180, 800, 390]:
        page.set_viewport_size({'width': width, 'height': 960})
        label = a.locator('.dsh-mk-secret-field>span').bounding_box()
        field = a.locator('[data-field="key"]').bounding_box()
        assert field['x'] > label['x'] and abs(field['y'] - label['y']) < 15
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    passed('API label/input stays inline at desktop, tablet and mobile without overflow')
    page.set_viewport_size({'width': 1180, 'height': 960})
    page.evaluate("""() => {window.motionCalls=[]; const animate=Element.prototype.animate;
      Element.prototype.animate=function(frames,options){window.motionCalls.push({ref:this.dataset.keyref,frames,options});return animate.call(this,frames,options);};}""")
    a.locator('[data-action="down"]').click()
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_B')
    expect(enabled).to_be_enabled()
    assert page.evaluate('motionCalls.some(call => call.options.duration === 240 && call.frames[0].transform !== call.frames[1].transform)')
    page.emulate_media(reduced_motion='reduce')
    page.evaluate('window.motionCalls=[]')
    a.locator('[data-action="up"]').click()
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_A')
    expect(enabled).to_be_enabled()
    assert page.evaluate('motionCalls.length') == 0
    page.emulate_media(reduced_motion='no-preference')
    passed('position swaps animate with FLIP; reduced motion skips animation')
    page.evaluate('window.motionCalls=[]')
    # The page is taller than the viewport: the handle must be on screen before
    # its box is used as mouse coordinates.
    a.scroll_into_view_if_needed()
    handle = a.locator('[data-action="drag"]').bounding_box()
    target = pool.locator('[data-keyref="KEY_B"]').bounding_box()
    assert handle['y'] >= 0 and target['y'] >= 0, (handle, target)
    page.mouse.move(handle['x'] + 12, handle['y'] + 12); page.mouse.down()
    page.mouse.move(target['x'] + 12, target['y'] + target['height'] / 2, steps=8)
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_B')
    assert page.evaluate('motionCalls.length') >= 1
    page.mouse.up(); expect(enabled).to_be_enabled()
    expect(pool.locator('.dsh-mk-key').first).to_have_attribute('data-keyref', 'KEY_B')
    passed('real pointer drag animates preview and preserves final order on release')
    chip = page.locator('.dsh-mk-chip')
    expect(chip).to_have_attribute('title', __import__('re').compile('运行'))
    chip.click()
    popup = page.locator('.dsh-mk-pop')
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="selections"]')).to_have_text('1')
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="requests"]')).to_have_text('2')
    expect(popup.locator('[data-usage-ref="KEY_A"]')).to_have_attribute('aria-label', '1 次选用 · 2 次请求')
    expect(popup.locator('[data-usage-ref="KEY_B"] [data-usage="selections"]')).to_have_text('0')
    expect(popup.locator('[data-usage-ref="KEY_B"] [data-usage="requests"]')).to_have_text('0')
    row = popup.locator('.dsh-mk-pop-key').first
    name = row.locator('span').bounding_box(); tail = row.locator('small').bounding_box()
    assert tail['x'] > name['x'] and abs(tail['y'] - name['y']) < 5
    expect(popup.locator('.dsh-mk-legend .dsh-mk-dot')).to_have_count(5)
    assert popup.locator('.dsh-mk-pop-key').first.locator('..').inner_text().count('可用') == 0
    passed('popup has inline name/suffix, color legend and current-session-only usage')
    activity = popup.locator('[data-status-ref="KEY_A"] .dsh-mk-key-activity')
    expect(activity).to_have_attribute('data-current', 'true')
    assert activity.evaluate("e => getComputedStyle(e, '::after').animationName") == 'none'
    current = popup.locator('[data-status-ref="KEY_A"]')
    assert current.evaluate('e=>getComputedStyle(e).borderTopColor') != 'rgba(0, 0, 0, 0)'
    assert current.evaluate('e=>getComputedStyle(e).backgroundColor') != popup.evaluate('e=>getComputedStyle(e).backgroundColor')
    page.request.get(base + '/fixture/flight?count=1')
    expect(activity).to_have_attribute('data-busy', 'true', timeout=7000)
    assert activity.evaluate("e => getComputedStyle(e, '::after').animationName") == 'none'
    page.emulate_media(reduced_motion='reduce')
    assert activity.evaluate("e => getComputedStyle(e, '::after').animationName") == 'none'
    page.emulate_media(reduced_motion='no-preference')
    page.request.get(base + '/fixture/flight?count=0')
    expect(activity).to_have_attribute('data-busy', 'false', timeout=7000)
    passed('current and in-flight key use unclipped pale-green fill/border, without rings')
    page.evaluate("changeSession('session-two')")
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="selections"]')).to_have_text('0')
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="requests"]')).to_have_text('0')
    expect(popup.locator('.dsh-mk-key-activity[data-current="true"]')).to_have_count(0)
    page.evaluate("changeSession('session-one')")
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="selections"]')).to_have_text('1')
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="requests"]')).to_have_text('2')
    passed('switching conversations clears stale counts and loads the correct session')
    before = len(page.request.get(base + '/fixture/inspect').json()['probes'])
    popup.locator('[data-action="testAgain"]').click()
    expect(popup.locator('[data-action="testAgain"]')).to_be_enabled()
    assert len(page.request.get(base + '/fixture/inspect').json()['probes']) == before + 1
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="selections"]')).to_have_text('1')
    expect(popup.locator('[data-usage-ref="KEY_A"] [data-usage="requests"]')).to_have_text('2')
    passed('test again runs fake adapter, refreshes report and does not add conversation requests')
    page.request.get(base + '/fixture/unavailable')
    popup.locator('[data-action="testAgain"]').click()
    expect(popup.locator('[role="alert"]')).to_contain_text('重启')
    expect(popup.locator('[data-action="testAgain"]')).to_be_enabled()
    page.request.get(base + '/fixture/unavailable')
    popup.locator('[data-action="testAgain"]').click()
    expect(popup.locator('[role="alert"]')).to_have_count(0)
    expect(popup.locator('[data-action="testAgain"]')).to_be_enabled()
    passed('retest error is visible and retry clears it instead of leaving button busy')
    page.screenshot(path=str(output / 'status-session-legend.png'), full_page=True)
    popup.get_by_role('button', name='打开设置', exact=True).click()
    expect(popup).to_have_count(0)
    assert page.evaluate('settingsOpened') == 'dsh-multi-key'
    passed('open settings uses actual shell store openSection, not main-panel navigation')
    page.locator('[data-pool-tab="main"]').click()
    page.locator('[data-tab="settings"]').click()
    policy = page.locator('[data-section="poolPolicy"]')
    policy.locator('[data-field="pool_modelBound"]').select_option('on')
    policy.locator('[data-action="savePoolRetry"]').click()
    expect(policy.locator('[data-action="savePoolRetry"]')).to_be_disabled()
    assert page.request.get(base + '/fixture/inspect').json()['raw']['pools']['main']['retry']['modelBound'] is True
    # The global policy lives under the all-pools scope.
    page.locator('[data-pool-tab="*"]').click()
    security = page.locator('[data-section="security"]')
    expect(security.locator('[data-field="probeInterval"]')).to_have_value('3')
    security.locator('[data-field="probeInterval"]').fill('4')
    security.get_by_role('button', name='保存', exact=True).click()
    expect(security.get_by_role('button', name='保存', exact=True)).to_be_enabled()
    assert page.request.get(base + '/fixture/inspect').json()['raw']['probe']['intervalMs'] == 4000
    page.locator('[data-tab="keys"]').click()
    expect(enabled).to_be_enabled()
    passed('test model and pacing settings persist via targeted config operations')
    a.locator('.dsh-mk-manual summary').click()
    a.locator('[data-action="markUnreachable"]').click()
    expect(enabled).to_be_enabled()
    expect(chip).to_have_attribute('title', __import__('re').compile('已运行 · 暂无可用密钥'))
    passed('no eligible key is not falsely reported as plugin not running')

    # ---- one pool at a time: a picker on top, this pool's status and settings below
    state = page.request.get(base + '/dsh-multi-key/state').json()
    assert page.request.put(base + '/dsh-multi-key/config', data={
        'revision': state['revision'], 'ops': [
            {'op': 'set', 'path': ['pools', 'second'],
             'value': {'provider': 'beta', 'entries': [{'ref': 'KEY_B', 'name': '备用账号', 'priority': 10, 'enabled': True}]}}]}).ok
    page.reload(); page.wait_for_load_state('networkidle')
    # The default scope is "all": every pool is on the page until one is chosen.
    expect(page.locator('[data-pool-tab="*"]')).to_have_attribute('aria-selected', 'true')
    assert page.locator('.dsh-mk-card[data-pool]').count() == 2
    page.locator('[data-pool-tab="second"]').click()
    expect(page.locator('[data-pool="second"]')).to_be_visible()
    assert page.locator('[data-pool="main"]').count() == 0
    expect(page.locator('[data-pool-tab="second"]')).to_have_attribute('aria-selected', 'true')
    page.locator('[data-pool-tab="*"]').click()
    assert page.locator('.dsh-mk-card[data-pool]').count() == 2
    passed('the picker scopes the page: every pool at once, or exactly one')

    page.locator('[data-pool-tab="second"]').click()
    second = page.locator('[data-pool="second"]')
    head = second.locator('.dsh-mk-card-head')
    enabled_box = head.locator('[data-field="poolEnabled"]').bounding_box()
    test_box = head.locator('[data-action="testPool"]').bounding_box()
    assert enabled_box and test_box and abs(enabled_box['y'] - test_box['y']) < 16 and test_box['x'] > enabled_box['x']
    passed('the pool switch and its test button open the pool page')

    before = len(page.request.get(base + '/fixture/inspect').json()['probes'])
    second.locator('[data-action="testPool"]').click()
    expect(second.locator('[data-action="testPool"]')).to_be_enabled()
    assert len(page.request.get(base + '/fixture/inspect').json()['probes']) == before + 1
    expect(second.locator('[data-section="poolReport"]')).to_be_visible()
    passed('one pool can be tested on its own and keeps its own result')

    page.locator('[data-pool-tab="second"]').click()
    page.locator('[data-tab="settings"]').click()
    policy = page.locator('[data-section="poolPolicy"]')
    field = policy.locator('[data-field="pool_switchEveryCalls"]')
    # An empty field follows the global policy, and says which value it inherits.
    assert '跟随全局' in (field.get_attribute('placeholder') or '')
    field.fill('3')
    policy.locator('[data-action="savePoolRetry"]').click()
    expect(policy.locator('[data-action="savePoolRetry"]')).to_be_disabled()
    raw = page.request.get(base + '/fixture/inspect').json()['raw']
    assert raw['pools']['second']['retry'] == {'switchEveryCalls': 3}, raw['pools']['second']
    passed("setting a value makes it this pool's own; the placeholder shows the global one")

    policy.locator('[data-field="quotaDailyAtMode"]').select_option('time')
    policy.locator('[data-field="quotaDailyAt"]').fill('08:00')
    policy.locator('[data-action="savePoolRetry"]').click()
    expect(policy.locator('[data-action="savePoolRetry"]')).to_be_disabled()
    raw = page.request.get(base + '/fixture/inspect').json()['raw']
    assert raw['pools']['second']['retry']['quotaDailyAt'] == '08:00', raw['pools']['second']
    passed('the pool runs its own daily quota cooldown while other fields stay global')

    field.fill('')
    policy.locator('[data-field="quotaDailyAtMode"]').select_option('')
    policy.locator('[data-action="savePoolRetry"]').click()
    expect(policy.locator('[data-action="savePoolRetry"]')).to_be_disabled()
    raw = page.request.get(base + '/fixture/inspect').json()['raw']
    assert 'switchEveryCalls' not in raw['pools']['second'].get('retry', {}), raw['pools']['second']
    assert 'quotaDailyAt' not in raw['pools']['second'].get('retry', {}), raw['pools']['second']
    assert page.request.get(base + '/dsh-multi-key/state').json()['pools'][1]['retry']['switchEveryCalls'] == 0
    passed('clearing a value hands the field back to the global policy')
    assert not errors, errors
    passed('no browser runtime errors')
    browser.close()
print(f'{checks}/{checks} checks passed')
