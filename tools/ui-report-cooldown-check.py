"""Report timestamps/colors, conditional custom cooldowns and content-driven rows."""
import os
import tempfile
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base=sys.argv[1]
out = Path(os.environ.get('DSH_UI_SCREENSHOTS', str(Path(tempfile.gettempdir()) / 'dsh-mk-ui-test')))
out.mkdir(parents=True, exist_ok=True)
out.mkdir(parents=True,exist_ok=True)
checks=0
def passed(name):
    global checks
    checks+=1
    print('  ok  '+name)

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    page=browser.new_page(viewport={'width':1180,'height':1000})
    page.add_init_script('window.EventSource=undefined')
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.request.get(base+'/fixture/reset')
    page.request.get(base+'/fixture/report')
    page.goto(base+'/?surface=row');page.wait_for_load_state('networkidle')
    page.locator('[data-tab="report"]').click()
    report=page.locator('[data-section="report"]')
    expect(report).to_contain_text('开始时间：')
    expect(report).to_contain_text('完成时间：')
    for stamp in report.locator('.dsh-mk-report-row .dsh-mk-report-time').all():
        import re
        assert re.match(r'测试时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}',stamp.inner_text())
    passed('report shows start/end and every completed key timestamp to seconds')
    colors={}
    for theme in ['light','dark']:
        page.emulate_media(color_scheme=theme)
        colors={kind:report.locator(f'.dsh-mk-report-row [data-outcome="{kind}"]').evaluate('e=>getComputedStyle(e).color')
            for kind in ['ok','quota','auth','unreachable','error','rate-limit']}
        assert len(set(colors.values()))==4,colors
        assert colors['auth']==colors['unreachable']==colors['error']
        assert report.locator('.dsh-mk-summary [data-outcome="quota"]').evaluate('e=>getComputedStyle(e).color')==colors['quota']
        page.screenshot(path=str(out/f'report-timestamps-{theme}.png'),full_page=True)
    passed('light/dark report uses distinct success, quota, temporary-limit and error colors')
    page.emulate_media(color_scheme='light')
    page.locator('[data-tab="keys"]').click()
    a=page.locator('[data-keyref="KEY_A"]')
    expect(a.locator('.dsh-mk-test-result')).to_contain_text('额度耗尽 · 1.1s')
    expect(a.locator('.dsh-mk-test-result')).to_have_attribute('title',re.compile(r'测试时间：\d{4}-'))
    expect(a.locator('.dsh-mk-key-head')).not_to_contain_text('冷却剩余')
    # 420px used to force the result onto a new row regardless of available room.
    for width in [760,560,440,420,390,360,300,260]:
        page.locator('.fixture-host-detail').evaluate('(e,w)=>e.style.width=w+"px"',width)
        more=a.locator('.dsh-mk-manual summary').bounding_box()
        priority=a.locator('.dsh-mk-key-priority').bounding_box()
        result=a.locator('.dsh-mk-test-result').bounding_box()
        cooldown=a.locator('.dsh-mk-key-cooldown').bounding_box()
        assert result['y'] >= priority['y'], (width, priority, result)
        assert a.evaluate('e=>e.scrollWidth<=e.clientWidth'),width
        if width==420:a.screenshot(path=str(out/'corrected-footer-420.png'))
        if width==260:a.screenshot(path=str(out/'corrected-footer-260.png'))
    passed('identity, health and action regions wrap without horizontal overflow')
    a.locator('.dsh-mk-manual summary').click()
    expect(a.locator('[data-action="clear"]')).to_be_visible()
    assert a.evaluate('e=>e.scrollWidth<=e.clientWidth')
    a.locator('.dsh-mk-manual summary').click()
    passed('expanded manual controls remain below metadata without clipping')
    page.locator('.fixture-host-detail').evaluate('e=>e.style.width="760px"')
    page.locator('[data-tab="settings"]').click()
    policy=page.locator('[data-section="policy"]')
    quota=policy.locator('[data-field="quotaDailyAtMode"]')
    temp=policy.locator('[data-field="cooldownDailyAtMode"]')
    expect(quota).to_have_value('duration')
    expect(policy.locator('[data-field="quotaDailyAt"]')).to_have_count(0)
    policy.locator('[data-field="quotaCooldownMs"]').fill('12.5')
    quota.select_option('time')
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_have_count(0)
    policy.locator('[data-field="quotaDailyAt"]').fill('09:35')
    temp.select_option('time')
    expect(policy.locator('[data-field="cooldownMaxMs"]')).to_have_count(0)
    policy.locator('[data-field="cooldownDailyAt"]').fill('21:10')
    policy.screenshot(path=str(out/'custom-time-cooldown.png'))
    passed('duration/time mode renders only matching custom fields, independently per failure type')
    save=policy.locator('[data-action="savePolicy"]')
    policy.locator('[data-field="quotaDailyAt"]').fill('')
    expect(save).to_be_disabled()
    policy.locator('[data-field="quotaDailyAt"]').fill('09:35')
    quota.select_option('duration')
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_have_value('12.5')
    policy.locator('[data-field="quotaCooldownMs"]').fill('')
    expect(save).to_be_disabled()
    policy.locator('[data-field="quotaCooldownMs"]').fill('-1')
    expect(save).to_be_disabled()
    policy.locator('[data-field="quotaCooldownMs"]').fill('12.5')
    quota.select_option('time')
    expect(policy.locator('[data-field="quotaDailyAt"]')).to_have_value('09:35')
    save.click();expect(save).to_be_enabled()
    raw=page.request.get(base+'/fixture/inspect').json()['raw']['retry']
    assert raw['quotaDailyAt']=='09:35' and raw['cooldownDailyAt']=='21:10'
    assert raw['quotaCooldownMs']==750000
    page.reload();page.wait_for_load_state('networkidle')
    page.locator('[data-tab="settings"]').click()
    expect(quota).to_have_value('time')
    expect(policy.locator('[data-field="quotaDailyAt"]')).to_have_value('09:35')
    passed('custom HH:MM persists/reloads, modes retain drafts, blank/negative values cannot save')
    quota.select_option('duration');temp.select_option('duration')
    policy.locator('[data-field="cooldownMs"]').fill('3.75')
    expect(policy.locator('[data-field="quotaCooldownMs"]')).to_have_value('12.5')
    save.click();expect(save).to_be_enabled()
    raw=page.request.get(base+'/fixture/inspect').json()['raw']['retry']
    assert raw['quotaDailyAt']==raw['cooldownDailyAt']=='' and raw['cooldownMs']==225000
    policy.screenshot(path=str(out/'custom-duration-cooldown.png'))
    passed('custom fractional minutes persist without conversion loss; time mode is explicitly cleared')
    # Real isolated fake-adapter poll, not the seeded report.
    page.locator('[data-tab="keys"]').click()
    page.get_by_role('button',name='测试全部密钥',exact=True).click()
    page.locator('[data-tab="report"]').click()
    expect(report.locator('.dsh-mk-report-row')).to_have_count(1)
    expect(report.locator('.dsh-mk-report-row .dsh-mk-report-time')).not_to_contain_text('—')
    data=page.request.get(base+'/dsh-multi-key/state').json()['poll']['pools'][0]
    assert data['startedAt']<=data['entries'][0]['testedAt']<=data['finishedAt']
    passed('fake adapter poll generates actual per-key times within report start/end')
    assert not errors,errors
    passed('no browser runtime errors')
    browser.close()
print(f'{checks}/{checks} checks passed')
