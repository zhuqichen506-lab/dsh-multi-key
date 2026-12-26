"""Popover regression against the host's declared-service context facade."""
import os
import tempfile
import sys
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1]
checks = 0
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    for suffix, session in [('', True), ('?noSessionService=1', False), ('?emptySession=1', False)]:
        page = browser.new_page(viewport={'width': 1180, 'height': 960})
        page.add_init_script('window.EventSource = undefined')
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda message: errors.append(message.text) if message.type == 'error' else None)
        page.request.get(base + '/fixture/reset')
        page.goto(base + '/' + suffix)
        page.wait_for_load_state('networkidle')
        if 'emptySession' in suffix:
            page.evaluate('changeSession(undefined)')
        page.locator('.dsh-mk-chip').click()
        popup = page.locator('.dsh-mk-pop')
        expect(popup).to_be_visible()
        usage = popup.locator('[data-usage-ref="KEY_A"]')
        if session:
            expect(usage.locator('[data-usage="selections"]')).to_have_text('1')
            expect(usage.locator('[data-usage="requests"]')).to_have_text('2')
        else:
            expect(usage).to_have_text('无当前对话')
        if session:
            page.evaluate("changeSession('session-two')")
            expect(usage.locator('[data-usage="selections"]')).to_have_text('0')
            expect(usage.locator('[data-usage="requests"]')).to_have_text('0')
        popup.get_by_role('button', name='打开设置', exact=True).click()
        expect(popup).to_have_count(0)
        assert page.evaluate('settingsOpened') == 'dsh-multi-key'
        # Opening/reading the popover must never initiate a model probe.
        assert page.request.get(base + '/fixture/inspect').json()['probes'] == []
        assert not errors, errors
        checks += 1
        print('  ok  guarded host context: ' + (suffix or 'current session'))
        page.close()
    browser.close()
print(f'{checks}/{checks} checks passed')
