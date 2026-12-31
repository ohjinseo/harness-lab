import json
import os
import re
import sys

from cases import HERE, ROOT, load, sha
from live import DESIGN, TRIALS
from local import MODELS
from playwright.sync_api import sync_playwright

S = ROOT / ".corpus/famous/sources"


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
title:visible(label)&&label.scrollWidth<=label.clientWidth+1&&label.scrollHeight<=label.clientHeight+1&&[...range.getClientRects()].every(r=>r.left>=rect(label).left-1&&r.right<=rect(label).right+1&&r.bottom<=rect(label).bottom+1),
selected:(e=>['backgroundColor','borderColor','color','fontWeight','textDecorationLine','boxShadow','outline'].some(p=>getComputedStyle(e[0])[p]!==getComputedStyle(e[1])[p]))(all('.filters a')),
layout:all('.new-todo,.view label,.destroy,.footer a,.clear-completed,.todo-count').every(visible),
filters:all('.filters a').every(hit),
delete:all('.destroy').every(e=>hit(e)&&['::before','::after'].some(p=>!['none','normal'].includes(getComputedStyle(e,p).content))),
clear:hit(document.querySelector('.clear-completed')),
entry:parseFloat(getComputedStyle(document.querySelector('.new-todo')).fontSize)>=16,
checkbox:all('.toggle,#toggle-all').every(e=>hit(e)||[...e.labels].some(hit)),
separate:footer.every((e,i)=>footer.slice(i+1).every(f=>{let a=rect(e),b=rect(f);return a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom}))
}}"""
style = "e=>{let s=getComputedStyle(e);return [s.outline,s.boxShadow,s.backgroundColor,s.borderColor]}"


def grade(browser, css, extra=None):
    css = re.sub(r"^\x60{3}(?:css)?\s*|\s*\x60{3}$", "", css.strip())
    if re.search(r"@import|url\s*\(", css, re.IGNORECASE):
        raise ValueError("External resources are forbidden")
    record = {}
    page = browser.new_page()
    page.route("**/*", lambda route: route.abort())
    page.set_content(html)
    page.add_style_tag(content=css)
    page.add_style_tag(
        content="*,*:before,*:after{transition:none!important;animation:none!important}"
    )
    for lang, labels in [
        ("en", ["All", "Active", "Completed", "Clear completed", "2 items left"]),
        (
            "de",
            [
                "Alle",
                "Aktiv",
                "Erledigt",
                "Erledigte Aufgaben löschen",
                "2 Aufgaben übrig",
            ],
        ),
    ]:
        page.evaluate(
            """([lang,labels])=>{document.documentElement.lang=lang;
  [...document.querySelectorAll('.filters a'),document.querySelector('.clear-completed'),document.querySelector('.todo-count')].forEach((e,i)=>e.textContent=labels[i])}""",
            [lang, labels],
        )
        for w in (320, 390, 768, 1440):
            page.set_viewport_size({"width": w, "height": 1000})
            for size in [100, 150]:
                page.evaluate(
                    """size=>{let els=[...document.body.querySelectorAll('*')];els.forEach(e=>e.style.removeProperty('font-size'));
    if(size===150){let sizes=els.map(e=>parseFloat(getComputedStyle(e).fontSize)*1.5);
    els.forEach((e,i)=>e.style.setProperty('font-size',sizes[i]+'px','important'))}}""",
                    size,
                )
                page.evaluate("document.activeElement.blur()")
                checks = page.evaluate(measure)
                if extra is not None:
                    extra[f"{lang}-{w}-{size}"] = page.evaluate("""()=>{
      const selectors=['.filters a','.destroy','.clear-completed','.toggle','#toggle-all'];
      const issues=[];
      for(const s of selectors){
       const elements=[...document.querySelectorAll(s)];
       const boxes=e=>[e,...(e.labels||[])];
       const large=e=>{const r=e.getBoundingClientRect();return r.width>=44&&r.height>=44};
       const clickable=e=>{e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
       if(!elements.every(e=>boxes(e).some(large)))issues.push('small '+s);
       if(!elements.every(e=>boxes(e).some(clickable)))issues.push('blocked '+s);
      }
      window.scrollTo({left:0,top:0,behavior:'instant'});
      return issues
     }""")
                for key, selector in [
                    ("focus", ".new-todo"),
                    ("filterFocus", ".filters a"),
                ]:
                    target = page.locator(selector).first
                    page.evaluate("document.activeElement.blur()")
                    before = target.evaluate(style)
                    page.keyboard.press("Tab")
                    target.focus()
                    checks[key] = target.evaluate(
                        "e=>document.activeElement===e"
                    ) and before != target.evaluate(style)
                assert len(checks) == 12
                record[f"{lang}-{w}-{size}"] = [k for k, v in checks.items() if not v]
    page.close()
    return record


def main():
    path = HERE / "ui.json"
    pack = "--package" in sys.argv
    doc = {"runs": {}} if pack else load(path)
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.getenv(
                "CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
            )
        )
        if pack:
            doc["chrome"] = browser.version
        for model in MODELS:
            for arm in DESIGN:
                key = f"{model}_{arm}_css"
                if pack:
                    d = TRIALS / key
                    info = load(d / "meta.json")
                    assert info["exit"] == 0 and not info["tools"] and info["usage"]
                    css = (d / "answer").read_text()
                    doc["runs"][key] = {"meta": info, "css": css, "digest": sha(css)}
                item = doc["runs"][key]
                assert sha(item["css"]) == item["digest"]
                extra = {}
                results = grade(browser, item["css"], extra)
                if pack:
                    item["exploratory"] = extra
                else:
                    assert item["exploratory"] == extra, key
                if pack:
                    item["failed"] = results
                else:
                    assert item["failed"] == results, key
                print(key, 192 - sum(len(x) for x in results.values()), flush=True)
        for rule, metric in [
            ("html{min-width:1800px}", "width"),
            (".filters a{display:none}", "filters"),
            (".new-todo{font-size:8px}", "entry"),
            (".clear-completed{display:none}", "clear"),
        ]:
            assert all(metric in failures for failures in grade(browser, rule).values())
        browser.close()
    if pack:
        path.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
