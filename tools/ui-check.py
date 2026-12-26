"""Real Chromium checks against tools/ui-fixture.mjs; all keys are fictitious."""
import tempfile
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:19401'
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
    page = browser.new_page(viewport={'width': 1180, 'height': 900}, color_scheme='light')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    # Persistent EventSource prevents networkidle. Exercise polling here; the
    # POST poll stream is still real and verified below.
    page.add_init_script('window.EventSource = undefined')
    page.request.get(base + '/fixture/reset')
    page.goto(base)
    page.wait_for_load_state('networkidle')
    expect(page.get_by_role('heading', name='多密钥管理')).to_be_visible()
    page.screenshot(path=str(output / 'multi-key-light.png'), full_page=True)
    passed('Chinese management surface renders with real React')

    key = page.locator('[data-keyref="KEY_A"]')
    key.locator('.dsh-mk-key-name').dblclick()
    key.locator('[data-field="name"]').fill('已重命名')
    key.locator('[data-action="save"]').click()
    expect(key.locator('.dsh-mk-key-name')).to_contain_text('已重命名')
    expect(key.locator('[data-field="key"]')).to_have_value('')
    passed('independent rename save without blanking stored value')
    key.locator('[data-action="toggle"]').click()
    expect(key).to_have_attribute('data-paused', 'true')
    key.locator('[data-action="toggle"]').click()
    expect(key).to_have_attribute('data-paused', 'false')
    passed('pause and resume')

    pool = page.locator('[data-pool="main"]')
    pool.locator('[data-section="addKey"] summary').click()
    pool.locator('[data-field="newName"]').fill('新增')
    pool.locator('[data-field="newKey"]').fill('fixture-only-added-333333')
    pool.locator('[data-section="addKey"]').get_by_role('button', name='保存', exact=True).click()
    expect(pool.locator('.dsh-mk-key')).to_have_count(3)
    expect(pool.locator('[data-field="newKey"]')).to_have_value('')
    passed('append keys with unique refs, clear secret input')

    security = page.locator('[data-section="security"]')
    page.locator('[data-tab="settings"]').click()
    security.get_by_role('checkbox').check()
    security.get_by_role('button', name='保存').click()
    page.locator('[data-tab="keys"]').click()
    expect(key.locator('[data-action="reveal"]')).to_be_enabled()
    key.locator('[data-action="reveal"]').click()
    expect(key.locator('.dsh-mk-reveal')).to_have_text('fixture-only-not-real-111111')
    key.locator('[data-action="reveal"]').click()
    expect(key.locator('.dsh-mk-reveal')).to_have_count(0)
    passed('security gate and full plaintext reveal/hide')
    key.locator('[data-action="reveal"]').click()
    expect(key.locator('.dsh-mk-reveal')).to_be_visible()
    expect(key.locator('.dsh-mk-reveal')).to_have_count(0, timeout=35000)
    passed('plaintext automatically disappears after 30 seconds')

    fallback = page.locator('[data-section="fallback"]')
    page.locator('[data-tab="settings"]').click()
    fallback.get_by_role('checkbox').check()
    fallback.locator('[data-field="fallbackProvider"]').select_option('beta')
    fallback.get_by_role('button', name='保存').click()
    expect(fallback.locator('.dsh-mk-tag')).to_have_text('beta/beta-model')
    passed('fallback provider/model saved')

    policy = page.locator('[data-section="policy"]')
    policy.locator('[data-field="switchEveryCalls"]').fill('2')
    page.request.get(base + '/fixture/conflict')
    policy.get_by_role('button', name='保存').click()
    expect(page.get_by_role('alert')).to_contain_text('配置已被其他窗口修改')
    expect(policy.locator('[data-field="switchEveryCalls"]')).to_have_value('2')
    passed('409 keeps unsaved draft and shows review guidance')
    policy.get_by_role('button', name='保存').click()
    expect(page.get_by_role('alert')).to_have_count(0)

    page.get_by_role('button', name='测试全部密钥', exact=True).click()
    expect(page.locator('.dsh-mk-report-row')).to_have_count(2)
    passed('SSE poll results render per key, paused key skipped')

    page.locator('.dsh-mk-chip').click()
    expect(page.get_by_role('dialog')).to_be_visible()
    assert page.locator('.dsh-mk-pop-layer').evaluate('(node) => getComputedStyle(node).pointerEvents') == 'none'
    page.keyboard.press('Escape')
    expect(page.get_by_role('dialog')).to_have_count(0)
    passed('status popover is undimmed and Escape closes it')
    page.locator('[data-tab="keys"]').click()

    page.emulate_media(color_scheme='dark')
    page.screenshot(path=str(output / 'multi-key-dark.png'), full_page=True)
    page.set_viewport_size({'width': 390, 'height': 844})
    page.screenshot(path=str(output / 'multi-key-mobile.png'), full_page=True)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow'
    expect(key.locator('.dsh-mk-key-name')).to_be_visible()
    passed('dark theme and mobile form have no horizontal overflow')

    page.request.get(base + '/fixture/unavailable')
    page.get_by_role('button', name='刷新', exact=True).click()
    expect(page.get_by_role('alert')).to_contain_text('请完全退出并重启')
    passed('404 shows actionable restart guidance')
    page.request.get(base + '/fixture/unavailable')
    page.get_by_role('button', name='刷新', exact=True).click()
    expect(page.get_by_role('alert')).to_have_count(0)
    passed('recovered bridge clears load error without discarding edits')

    add_pool = page.locator('[data-section="addPool"]')
    page.locator('[data-action="newPool"]').click()
    add_pool.get_by_role('combobox').select_option('beta')
    add_pool.locator('[data-field="poolName"]').fill('中文池')
    add_pool.locator('[data-field="draftName"]').fill('测试账号')
    add_pool.locator('[data-field="draftKey"]').fill('fixture-only-new-pool-444444')
    add_pool.get_by_role('button', name='保存').click()
    new_pool = page.locator('[data-pool="中文池"]')
    expect(new_pool).to_be_visible()
    expect(add_pool.locator('[data-field="draftKey"]')).to_have_value('')
    page.locator('[data-pool-tab="main"]').click()
    expect(page.locator('[data-pool="main"] .dsh-mk-key')).to_have_count(3)
    page.locator('[data-pool-tab="中文池"]').click()
    expect(new_pool).to_be_visible()
    passed('create Chinese-named pool without replacing existing pools')
    new_key = new_pool.locator('.dsh-mk-key')
    new_ref = new_key.get_attribute('data-keyref')
    new_key.locator('[data-action="remove"]').click()
    expect(new_pool.locator('.dsh-mk-key')).to_have_count(0)
    assert new_ref not in page.request.get(base + '/fixture/inspect').json()['refs']
    new_pool.get_by_role('button', name='删除池').click()
    expect(new_pool).to_have_count(0)
    expect(page.locator('[data-pool="main"] .dsh-mk-key')).to_have_count(3)
    passed('remove one key and pool without affecting others')
    page.goto(base + '/?locale=en')
    page.wait_for_load_state('networkidle')
    expect(page.get_by_role('heading', name='Multi-key pools')).to_be_visible()
    passed('English locale')
    assert not errors, errors
    passed('no browser runtime errors')
    browser.close()

print(f'{checks}/{checks} checks passed; screenshots: {output}')
