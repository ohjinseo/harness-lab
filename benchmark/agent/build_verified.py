"""Reconstruct the fifth Codex submission using CPython's local Unicode tables.
The generation and repair commands have been joined without intermediate files.
"""

import json, unicodedata as u, html

A = {}


def add(k, f, a, b):
    A[k] = dict(fn="s=>" + f, smoke=[a, b])


def j(x):
    return json.dumps(x, separators=(",", ":"))


C = list(map(chr, range(0x110000)))


def cls(p):
    r = []
    last = -2
    for i, c in enumerate(C):
        if p(c):
            if last + 1 == i:
                r[-1][1] = i
            else:
                r.append([i, i])
            last = i

    def esc(n):
        return r"\u{%x}" % n

    return "[" + "".join(esc(a) + ("-" + esc(b) if a < b else "") for a, b in r) + "]"


def mp(f):
    return j({c: f(c) for c in C if f(c) != c})


def test(p):
    return "/" + cls(p) + "/u.test(c)"


ws = cls(str.isspace)
trim = "s.replace(/^" + ws + "+|" + ws + '+$/gu,"")'
cased = test(lambda c: c.isupper() or c.islower() or c.istitle())
ign = test(
    lambda c: (
        ("A" + c + "Σ").lower().endswith("ς")
        and ("Σ" + c + "A").lower().startswith("σ")
        and ("AΣ" + c + "A").lower()[1] == "σ"
        and ("AΣ" + c).lower()[1] == "ς"
    )
)
# detect case-ignorable by final sigma with and without preceding letter
ign = test(
    lambda c: ("A" + c + "Σ").lower().endswith("ς") and (c + "Σ").lower().endswith("σ")
)
lower = (
    "const l="
    + mp(str.lower)
    + ",a=[...s],ca=c=>"
    + cased
    + ",ig=c=>"
    + ign
    + ',near=(i,d)=>{while(a[i+=d]&&ig(a[i])){}return !!a[i]&&ca(a[i])},lo=(c,i)=>c==="Σ"&&near(i,-1)&&!near(i,1)?"ς":l[c]??c;'
)
fold = "const f=" + mp(str.casefold) + ',v=[...s].map(c=>f[c]??c).join("");'
add(
    "capitalize_identifier",
    "{"
    + lower
    + "const t="
    + mp(str.title)
    + ';return a.map((c,i)=>c==="_"?"":i&&ca(a[i-1])?lo(c,i):t[c]??c).join("")}',
    "foo_BAR_ßeta",
    "ǳuro_ΟΣ_2abc",
)
add(
    "is_bare_key",
    "/^"
    + cls(lambda c: c != "_" and c.isidentifier())
    + cls(lambda c: ("a" + c).isidentifier())
    + "*$/u.test(s)",
    "π2́",
    "_hidden",
)
add(
    "safe_field",
    "s.replace(/" + cls(lambda c: c == ":" or not c.isprintable()) + '/gu,"_")',
    "a:b\t🙂",
    "\u200bx\xa0y",
)
norm = ".replace(/" + ws + '+/gu," ").replace(/^ | $/g,"")'
add("normalize_spaces", 's.normalize("NFKC")' + norm, "  ﬁle\xa0Ａ ", "é\t\n①")
add(
    "case_history",
    "{"
    + lower
    + fold
    + "const h="
    + mp(str.upper)
    + ';return [a.map(c=>h[c]??c).join(""),a.map(lo).join(""),v]}',
    "Straße İ",
    "ΟΣ ﬃ",
)
add(
    "non_ascii_letters",
    "[...s].filter(c=>" + test(lambda c: not c.isascii() and c.isalpha()) + ").length",
    "A한β🙂",
    "𐐀2é",
)
w = cls(lambda c: c.isalnum() or c == "_")
add(
    "word_lengths",
    "(s.match(/" + w + "+/gu)||[]).map(x=>[...x].length)",
    "hi_2 𐐀!",
    "é-Ⅲ²",
)
add(
    "has_mixed_case",
    "/" + cls(str.isupper) + "/u.test(s)&&/" + cls(str.islower) + "/u.test(s)",
    "Γa",
    "ǅ123",
)
add(
    "first_cased",
    "[...s].find(c=>" + test(lambda c: c.lower() != c.upper()) + ')||""',
    "123中ß",
    "🙂42",
)
add(
    "alphabetical",
    "{"
    + fold
    + 'return [...new Set(v)].sort((a,b)=>a.codePointAt(0)-b.codePointAt(0)).join("")}',
    "ßSaA",
    "🙂Ωω\ue000",
)
add(
    "compact_path",
    's.split("/").filter(x=>x&&x!==".").join("/")',
    "//a/./b/",
    "../x//..",
)
add(
    "display_width",
    "[...s].reduce((n,c)=>n+("
    + test(u.combining)
    + "?0:"
    + test(lambda c: u.east_asian_width(c) in "WF")
    + "?2:1),0)",
    "é界",
    "🙂\u200dA",
)
add(
    "remove_marks",
    "s.replace(/" + cls(lambda c: u.category(c)[0] == "M") + '/gu,"")',
    "éकिं",
    "☀️a⃝",
)
add(
    "numeric_codes",
    "{const d="
    + j({c: u.digit(c) for c in C if c.isdigit()})
    + ";return [...s].map(c=>d[c]??null)}",
    "٣²A",
    "一𝟟½",
)
add("mask_number", "s.replace(/" + cls(str.isnumeric) + '/gu,"*")', "一½Ⅲx", "a٢3")
add("decimal_runs", "s.split(/[^" + cls(str.isdecimal)[1:] + "+/u)", "a12-٣b", "²𝟜.5")
add(
    "clean_html",
    r"""{const h="""
    + j(html.entities.html5)
    + ",bad="
    + j(
        {
            i: html.unescape("&#%d;" % i)
            for i in range(256)
            if html.unescape("&#%d;" % i) != chr(i)
        }
    )
    + r""";return s.replace(/&(#(?:[0-9]+|[xX][a-fA-F0-9]+);?|[^\t\n\f <&#;]{1,32};?)/gu,(m,x)=>{if(x[0]==="#"){let n=/^#x/i.test(x)?parseInt(x.slice(2),16):parseInt(x.slice(1),10);return bad[n]??(n>1114111||n>=55296&&n<=57343?"�":n>=64976&&n<=65007||(n&65535)>=65534?"":String.fromCodePoint(n))}for(let i=x.length;i>1;i--){let v=h[x.slice(0,i)];if(typeof v==="string")return v+x.slice(i)}return m}).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}""",
    "&copy; &lt; &#128;",
    "&notit; &#x1F600; <&",
)
add(
    "escape_part",
    r"""encodeURIComponent("""
    + trim
    + r""").replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase())""",
    " a/b! ",
    "\x1c한 🙂",
)
add(
    "unquote_path",
    r"""{let p=s.replace(/(?:%[\da-f]{2})+/gi,x=>{let b=x.slice(1).split("%").map(v=>parseInt(v,16)),o="";for(let i=0;i<b.length;){let c=b[i++];if(c<128){o+=String.fromCharCode(c);continue}if(c<194||c>244){o+="�";continue}let k=c<224?1:c<240?2:3,n=c&(127>>(k+1)),l=c===224?160:c===240?144:128,h=c===237?159:c===244?143:191;while(k&&b[i]>=l&&b[i]<=h){n=n*64+b[i++]%64;k--;l=128;h=191}o+=k?"�":String.fromCodePoint(n)}return o}),r=p.startsWith("/")?(/^\/\/(?!\/)/.test(p)?"//":"/"):"",a=[];for(let x of p.split("/")){if(!x||x===".")continue;if(x===".."){if(a.length&&a[a.length-1]!==".."){a.pop();continue}if(r)continue}a.push(x)}return r+a.join("/")||"."}""",
    "//a/%2e%2e/b%20c",
    "../%E2%82%AC/%FF",
)
add(
    "trim_lines",
    r"""{let a=s.split(/\r\n|[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]/);if(!a[a.length-1])a.pop();return a.map(s=>"""
    + trim
    + r""").join("\n")}""",
    " a \r\n b \n",
    "\x85x \u2028\n",
)
add(
    "banner",
    '{let a=[...s],n=Math.max(0,9-a.length);return "=".repeat(Math.ceil(n/2))+a.slice(0,9).join("")+"=".repeat(Math.floor(n/2))}',
    "🙂a",
    "1234567890",
)
letter = cls(lambda c: c == "_" or c.isalnum() and not c.isdecimal())
wrap = (
    r"""const W=/WCLASS/u,L=/LCLASS/u,P=/[!"'&.,?]/,a=[...s],z=i=>i>=0&&i<a.length&&W.test(a[i]),l=i=>i>=0&&i<a.length&&L.test(a[i]),chunks=[];let start=0;for(let i=0;i<a.length;){let b=i;if(a[i]===" "){while(a[i]===" ")i++}else if(a[i]==="-"&&a[i+1]==="-"&&(z(i-1)||P.test(a[i-1]))){while(a[i]==="-")i++;if(!z(i))i=b}if(i===b){while(i<a.length&&a[i]!==" "){if(a[i]==="-"&&a[i+1]==="-"&&(z(i-1)||P.test(a[i-1]))){let j=i+2;while(a[j]==="-")j++;if(z(j))break}let h=a[i]==="-"&&l(i-1)&&(l(i-2)||a[i-2]==="-"&&l(i-3))&&l(i+1)&&l(i+(a[i+2]==="-"?3:2));i++;if(h)break}}chunks.push(a.slice(b,i).join(""))}const len=x=>[...x].length,blank=x=>/^SPACE*$/.test(x);""".replace(
        "WCLASS", w
    )
    .replace("LCLASS", letter)
    .replace("SPACE", ws)
)
add(
    "abbrev",
    "{s=s"
    + norm
    + ";if([...s].length<=9)return s;"
    + wrap
    + 'let t="";for(let x of chunks){if(len(t)+len(x)>8)break;t+=x}return t.trimEnd()+"…"}',
    "one two three",
    "abc-def-ghijk",
)
add(
    "columns",
    r"""{let col=0;s=[...s].map(c=>{if(c==="\t"){let n=8-col%8;col+=n;return " ".repeat(n)}col=c==="\r"||c==="\n"?0:col+1;return /[\r\n\v\f]/.test(c)?" ":c}).join("");"""
    + wrap
    + """let out=[],i=0;while(i<chunks.length){if(out.length&&blank(chunks[i]))i++;let line=[],n=0;while(i<chunks.length&&n+len(chunks[i])<=7){n+=len(chunks[i]);line.push(chunks[i++])}if(!line.length&&i<chunks.length)line.push(chunks[i++]);if(line.length&&blank(line[line.length-1]))line.pop();if(line.length)out.push(line.join(""))}return out}""",
    "ab-cd-ef ghij",
    "  abc\tlongword x",
)
add(
    "json_string",
    r"""JSON.stringify("""
    + trim
    + r""").replace(/[\x7f-\uffff]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"))""",
    ' "한🙂" ',
    "a\n\\\x7f",
)
a = A
for k in ("columns", "abbrev"):
    a[k]["fn"] = a[k]["fn"].replace("*$/.test(x)", "*$/u.test(x)")
a["abbrev"]["fn"] = a["abbrev"]["fn"].replace("t.trimEnd()", 't.replace(/ +$/,"")')
a["abbrev"]["fn"] = a["abbrev"]["fn"].replace(
    "if(len(t)+len(x)>8)break;",
    """if(len(t)+len(x)>8){if(len(x)>9){let p=[...x].slice(0,9-len(t)),i=p.lastIndexOf("-");if(i>0&&i+len(t)<8&&p.slice(0,i).some(c=>c!=="-"))t+=p.slice(0,i+1).join("")}break}""",
)
print(json.dumps(a, indent=2))
