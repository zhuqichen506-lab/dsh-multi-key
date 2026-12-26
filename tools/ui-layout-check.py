"""Host-shaped layout regression. No real profile, credentials or model calls."""
import tempfile
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:19402'
output = Path(os.environ.get('DSH_UI_SCREENSHOTS', str(Path(tempfile.gettempdir()) / 'dsh-mk-ui-test')))
output.mkdir(parents=True, exist_ok=True)
output.mkdir(parents=True, exist_ok=True)
checks = 0
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1600, 'height': 1000})
    page.add_init_script('window.EventSource = undefined')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.request.get(base + '/fixture/reset')
    page.goto(base + '/?surface=row')
    page.wait_for_load_state('networkidle')
    panel = page.locator('.dsh-mk-body').first
    expect(panel.locator('[data-action="newPool"]')).to_be_visible()
    panel.locator('[data-action="newPool"]').click()
    expect(panel.locator('[data-section="addPool"]')).to_be_visible()
    # Creating a pool is its own page: the keys are not behind it.
    assert panel.locator('[data-keyref]').first.is_hidden()
    panel.locator('[data-action="newPool"]').click()
    expect(panel.locator('[data-keyref="KEY_A"]')).to_be_visible()
    # First assert must fail on the original regression: padding-only width.
    dimensions = page.evaluate('''() => ({parent: document.querySelector('[data-plugin-config]').getBoundingClientRect().width,
        panel: document.querySelector('[data-plugin-config] .dsh-mk-body').getBoundingClientRect().width})''')
    assert dimensions['panel'] >= dimensions['parent'] - 2, dimensions
    print('  ok  host row page fills the real column-flex config container')
    checks += 1
    expect(page.locator('.fixture-host-detailMain h1')).to_have_text('多密钥管理')
    # The host already titles and describes this surface; the panel must not
    # repeat either of them.
    expect(panel.locator('.dsh-mk-intro h2')).to_have_count(0)
    expect(panel.get_by_role('button', name='测试全部密钥', exact=True)).to_be_visible()
    expect(panel.locator('.dsh-mk-intro .dsh-mk-tag')).to_have_text('宿主凭据库')
    expect(page.locator('.fixture-host-detailMain p')).to_contain_text('自动切换')
    assert 'Multiple API keys' not in page.locator('.fixture-host-detailMain').inner_text()
    print('  ok  host reads Chinese title/description from meta fields')
    checks += 1
    expect(page.locator('[data-slot-summary] .dsh-mk-body')).to_have_count(0)
    expect(page.locator('[data-slot-summary]')).to_contain_text('自动故障切换')
    print('  ok  summary slot never renders a second full management form')
    checks += 1
    for scheme in ['light', 'dark']:
        page.emulate_media(color_scheme=scheme)
        for width in [1600, 800, 390]:
            page.set_viewport_size({'width': width, 'height': 900})
            expect(page.locator('[data-keyref="KEY_A"] [data-field="key"]')).to_be_visible()
            key_input = page.locator('[data-keyref="KEY_A"] [data-field="key"]').bounding_box()
            if width >= 800:
                # The credential input keeps real room; only the narrow rail
                # shrinks it to a stub.
                assert key_input['width'] >= 120, (width, key_input)
            dimensions = panel.bounding_box()
            assert dimensions['width'] >= min(width - 100, 900), dimensions
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (scheme, width)
            assert panel.locator('.dsh-mk-intro .dsh-mk-tag').bounding_box()['height'] < 40
            page.screenshot(path=str(output / f'host-row-{scheme}-{width}.png'), full_page=True)
            print(f'  ok  host row {scheme} {width}px: readable width, editable controls, no overflow')
            checks += 1
    # Also exercise start/center alignment and intrinsic grid sizing, independent
    # of viewport size, with the panel still an inline-size query container.
    page.set_viewport_size({'width': 1600, 'height': 900})
    for style in ['display:flex;flex-direction:column;align-items:center',
                  'display:flex;flex-direction:column;align-items:flex-start',
                  'display:grid;grid-template-columns:1fr']:
        page.locator('[data-plugin-config]').evaluate('(node, style) => node.style.cssText = style', style)
        assert panel.bounding_box()['width'] >= 900
        print('  ok  intrinsic-size container: ' + style)
        checks += 1
    # The settings sidebar is a narrow fixed column: the same page must stay
    # usable there, from a 260px rail to a 420px panel.
    page.goto(base + '/?surface=row&settingsSidebar=1')
    page.wait_for_load_state('networkidle')
    panel = page.locator('.dsh-mk-body').first
    page.locator('[data-action="newPool"]').click()
    expect(panel.locator('[data-section="addPool"]')).to_be_visible()
    assert panel.evaluate('e => e.scrollWidth <= e.clientWidth'), 'the create page fits the rail too'
    page.locator('[data-action="newPool"]').click()
    expect(panel.locator('[data-keyref="KEY_A"]')).to_be_visible()
    for width in [260, 320, 420]:
        page.locator('.fixture-host-detail').evaluate(
            '(node, w) => { node.style.width = w + "px"; node.style.maxWidth = "100%"; }', width)
        expect(page.locator('[data-keyref="KEY_A"] [data-field="key"]')).to_be_visible()
        assert panel.evaluate('e => e.scrollWidth <= e.clientWidth'), width
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        expect(panel.locator('[data-pool-tab="main"]')).to_be_visible()
        expect(panel.locator('[data-field="poolEnabled"]')).to_be_visible()
        # The pool switch is a pill, never collapsed into a plain checkbox.
        switch = panel.locator('[data-field="poolEnabled"]').bounding_box()
        assert switch['width'] >= 32 and switch['height'] >= 18, switch
        expect(panel.locator('[data-action="testPool"]')).to_be_visible()
        expect(panel.locator('[data-action="newPool"]')).to_be_visible()
        page.screenshot(path=str(output / f'settings-sidebar-{width}.png'), full_page=True)
        print(f'  ok  settings sidebar {width}px: picker, pool actions and keys fit without overflow')
        checks += 1
    # The pool's own settings page has to fit the rail as well.
    page.locator('[data-pool-tab="main"]').click()
    page.locator('[data-tab="settings"]').click()
    expect(panel.locator('[data-action="savePoolRetry"]')).to_be_visible()
    assert panel.evaluate('e => e.scrollWidth <= e.clientWidth')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    print('  ok  the pool settings page fits the rail too')
    checks += 1
    # On the settings surface the panel owns its title, and it stays compact.
    page.goto(base + '/')
    page.wait_for_load_state('networkidle')
    panel = page.locator('.dsh-mk-body').first
    title = panel.locator('.dsh-mk-intro h2')
    expect(title).to_be_visible()
    expect(title).to_have_text('多密钥管理')
    assert title.bounding_box()['height'] < 50
    expect(panel.locator('.dsh-mk-intro-actions')).to_be_visible()
    print('  ok  settings surface carries one compact title of its own')
    checks += 1
    assert not errors, errors
    browser.close()
print(f'{checks}/{checks} checks passed; host-shaped screenshots: {output}')
