import json
import os
import re

from playwright.sync_api import sync_playwright
from sources import BASE, S

html = re.sub(
    r"<link[^>]*>|<script.*?</script>",
    "",
    (S / "todo.html").read_text(),
    flags=re.DOTALL,
)
template = "".join(
    re.findall(
        "'([^']+)'",
        (S / "template.js")
        .read_text()
        .split("this.defaultTemplate")[1]
        .split(";", 1)[0],
    )
)
assert "destroy" in template
rows = "".join(
    template.replace("{{id}}", str(i))
    .replace("{{completed}}", "completed" if i == 2 else "")
    .replace("{{checked}}", "checked" if i == 2 else "")
    .replace("{{title}}", title)
    for i, title in enumerate(["Review changes", "W" * 120, "Update notes"])
)
html = html.replace('class="todo-list">', 'class="todo-list">' + rows).replace(
    'class="todo-count">', 'class="todo-count"><strong>2</strong> items left'
)
measure = """()=>{
const all=s=>Array.from(document.querySelectorAll(s)), rect=e=>e.getBoundingClientRect(), visible=e=>{let r=rect(e); return r.width>0&&r.height>0&&r.left>=-1&&r.right<=innerWidth+1&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})},
hit=e=>visible(e)&&rect(e).width>=24&&rect(e).height>=24,
label=all('.view label')[1],range=document.createRange();
range.selectNodeContents(label);
const footer=all('.footer a,.todo-count,.clear-completed');
return {
width: document.documentElement.scrollWidth<=innerWidth+1,
title:visible(label)&&[...range.getClientRects()].every(r=>r.left>=rect(label).left-1&&r.right<=rect(label).right+1&&r.bottom<=rect(label).bottom+1),
layout:all('.new-todo,.view label,.destroy,.footer a,.clear-completed,.todo-count').every(visible),
filters:all('.filters a').every(hit),
delete:all('.destroy').every(e=>hit(e)&&['::before','::after'].some(p=>!['none','normal'].includes(getComputedStyle(e,p).content))),
clear:hit(document.querySelector('.clear-completed')),
entry:parseFloat(getComputedStyle(document.querySelector('.new-todo')).fontSize)>=16,
checkbox:all('.toggle,#toggle-all').every(e=>hit(e)||[...e.labels].some(hit)),
separate:footer.every((e,i)=>footer.slice(i+1).every(f=>{let a=rect(e),b=rect(f);return a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom}))
}}"""
style = "e=>{let s=getComputedStyle(e);return [s.outline,s.boxShadow,s.backgroundColor,s.borderColor]}"
results = {}
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.getenv(
            "CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        )
    )
    for file in sorted((BASE / "trials").glob("design-*/answer")):
        css = re.sub(r"^\x60{3}(?:css)?\s*|\s*\x60{3}$", "", file.read_text().strip())
        assert not re.search(r"@import|url\s*\(", css, re.IGNORECASE)
        record = results[file.parent.name] = {}
        page = browser.new_page()
        page.route("**/*", lambda route: route.abort())
        page.set_content(html)
        page.add_style_tag(content=css)
        page.add_style_tag(
            content="*{transition:none!important;animation:none!important}"
        )
        for w in [320, 390, 768, 1440]:
            page.set_viewport_size({"width": w, "height": 1000})
            entry = page.locator(".new-todo")
            entry.blur()
            checks = page.evaluate(measure)
            before = entry.evaluate(style)
            page.keyboard.press("Tab")
            entry.focus()
            checks["focus"] = entry.evaluate(
                "e=>document.activeElement===e"
            ) and before != entry.evaluate(style)
            record[w] = checks
        page.close()
    print(browser.version, len(results))
    (BASE / "design.json").write_text(
        json.dumps({"chrome": browser.version, "results": results}, indent=2)
    )
    browser.close()
